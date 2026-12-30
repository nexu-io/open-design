import { internalStudioPath, isStudioHome, mergedStudioPath } from '../../../shared/merged-studio-path';
import {
  apiPath,
  assetPath,
  fromPublic,
  isAssetPath,
  isAuthPath,
  isSiteApiPath,
  readPublicBase,
  toPublic,
  type PublicBase,
} from '../../../shared/public-base';

/**
 * Studio side of the merged-site public base (see `shared/public-base.ts`).
 *
 * Studio code keeps using internal paths (`/explore`, `/motion-api/...`, `/editor-assets/...`). When the document
 * carries the public base element, the browser-facing exits translate those paths: requests and element URLs through
 * `installPublicBaseRouting`, the router through its `basename`, and direct `location` writes through `publicUrl`.
 * Reads of the address bar go through `studioPathname`/`studioHref`. Without the element every helper returns its input
 * unchanged and nothing is installed.
 */

// Public-site pricing routes (including subpaths like /pricing/team) remain at the merged host's root even though Studio accepts /pricing as a redirect fallback.
const PUBLIC_SITE_PRICING_PATH = /^\/(?:(?:en|zh(?:-CN|-cn)?|ja|ko|de|fr|es|pt-(?:BR|br)|it|ru|tr)\/)?pricing(?:\/|$)/;

// The route table (shared/spa-routes.ts) pulls the Studio catalog, which the entry boot must not load. The router
// registers it before rendering; until then every non-API, non-asset path is treated as a Studio page.
let isStudioRoute: (pathname: string) => boolean = () => true;

/** Sets which same-origin paths are Studio pages; other paths (public-site pages) stay at the merged host's root. */
export function registerStudioRoutes(predicate: (pathname: string) => boolean): void {
  isStudioRoute = predicate;
}

/** The router basename for the current document, or undefined when the Studio runs at the origin root. */
export function studioRouterBasename(base: PublicBase | null = readPublicBase()): string | undefined {
  return base?.pagePrefix;
}

/** Same-origin absolute URL → `[origin, root-relative rest]`; null for anything that is not ours. */
function splitAbsolute(input: string, base: PublicBase): readonly [string, string] | null {
  if (!/^https?:\/\//i.test(input)) return null;
  try {
    const url = new URL(input);
    if (url.origin !== base.origin && url.origin !== globalThis.location?.origin) return null;
    return [url.origin, url.pathname + url.search + url.hash];
  } catch {
    // fail-open: a malformed URL is not ours to translate and passes through unchanged.
    return null;
  }
}

function within(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Internal URL → the URL the browser must use: sign-in and API routes under their API prefixes, build files under the
 * asset prefix and Studio routes (see `registerStudioRoutes`) under the page prefix. Other same-origin paths (public-site pages such as `/pricing`),
 * already-public paths, relative paths, other origins and `blob:`/`data:` URLs pass through. Idempotent.
 */
export function publicUrl(input: string, base: PublicBase | null = readPublicBase()): string {
  if (!base || typeof input !== 'string') return input;
  if (!input.startsWith('/')) {
    const absolute = splitAbsolute(input, base);
    return absolute ? absolute[0] + publicUrl(absolute[1], base) : input;
  }
  if (input.startsWith('//') || input.startsWith('/\\')) return input;
  const end = input.search(/[?#]/);
  const pathname = end < 0 ? input : input.slice(0, end);
  if (within(pathname, base.pagePrefix)) return base.pagePrefix + mergedStudioPath(input.slice(base.pagePrefix.length));
  if ([base.apiPrefix, base.authPrefix, base.assetPrefix].some(prefix => within(pathname, prefix))) return input;
  const canonical = mergedStudioPath(input);
  if (canonical !== input || isStudioHome(pathname) || pathname === '/mcp/') return base.pagePrefix + canonical;
  if (isAuthPath(pathname) || isSiteApiPath(pathname)) return apiPath(input, base);
  if (isAssetPath(pathname)) return assetPath(input, base);
  if (within(pathname, '/cdn-cgi')) return input;
  if (PUBLIC_SITE_PRICING_PATH.test(pathname)) return input;
  // Only Studio routes move under the page prefix; the merged host serves its own pages at the root.
  return isStudioRoute(pathname) ? toPublic(input, base) : input;
}

/**
 * `publicUrl` for links and windows the Studio renders or opens. Public-site pages other than the root already stay put
 * because they are not Studio routes. The root is both: the Studio refers to its own root as `/`, while an absolute
 * same-origin root such as `https://open-design.ai/` is the public site's home link, so that one stays as written.
 */
function publicLinkUrl(input: string, base: PublicBase): string {
  const absolute = input.startsWith('/') ? null : splitAbsolute(input, base);
  return absolute && /^\/(?:#.*)?$/.test(absolute[1]) ? input : publicUrl(input, base);
}

/** `publicUrl` for a `URL` object; returns the same object when nothing changes. */
function publicUrlObject(input: URL, base: PublicBase | null = readPublicBase()): URL {
  if (!base) return input;
  const next = publicUrl(input.href, base);
  return next === input.href ? input : new URL(next);
}

/** The address bar path as the router and route tables see it: `/studio/editor/x` → `/editor/x`. */
export function studioPathname(pathname: string = globalThis.location?.pathname ?? '/', base: PublicBase | null = readPublicBase()): string {
  if (!base) return pathname;
  const relative = pathname.startsWith(base.pagePrefix + '/mcp/') ? pathname.slice(base.pagePrefix.length) : fromPublic(pathname, base);
  return internalStudioPath(relative);
}

/** A URL with the page prefix removed, for code that parses the current route from an href. Defaults to the address bar. */
export function studioHref(href: string = globalThis.location?.href ?? '', base: PublicBase | null = readPublicBase()): string {
  if (!base) return href;
  if (href.startsWith('/')) return studioPathname(href, base);
  const absolute = splitAbsolute(href, base);
  return absolute ? absolute[0] + studioPathname(absolute[1], base) : href;
}

type Restore = () => void;

/** Element tags and the URL-valued IDL properties they expose (the attribute names are the lowercase forms). */
const ELEMENT_URL_PROPERTIES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['img', ['src']],
  ['script', ['src']],
  ['iframe', ['src']],
  ['video', ['src', 'poster']],
  ['audio', ['src']],
  ['source', ['src']],
  ['track', ['src']],
  ['embed', ['src']],
  ['input', ['src', 'formAction']],
  ['button', ['formAction']],
  ['a', ['href']],
  ['area', ['href']],
  ['link', ['href']],
  ['form', ['action']],
  ['object', ['data']],
];

const URL_ATTRIBUTES: ReadonlySet<string> = new Set(['src', 'href', 'poster', 'action', 'formaction', 'data']);
const URL_ATTRIBUTE_ELEMENTS: ReadonlySet<string> = new Set(ELEMENT_URL_PROPERTIES.map(([tag]) => tag.toUpperCase()));

/** The prototype in `start`'s chain that owns `property`, so the patch lands once where the browser defines it. */
function owningPrototype(start: object | null, property: string): object | null {
  for (let proto = start; proto; proto = Object.getPrototypeOf(proto)) {
    if (Object.prototype.hasOwnProperty.call(proto, property)) return proto;
  }
  return null;
}

function patchProperty(proto: object, property: string, rewrite: (value: string) => string): Restore | null {
  const descriptor = Object.getOwnPropertyDescriptor(proto, property);
  if (!descriptor?.set || !descriptor.configurable) return null;
  const set = descriptor.set;
  Object.defineProperty(proto, property, {
    ...descriptor,
    set(this: unknown, value: unknown) {
      set.call(this, typeof value === 'string' ? rewrite(value) : value);
    },
  });
  return () => Object.defineProperty(proto, property, descriptor);
}

type RoutingHost = Window & typeof globalThis;

/**
 * Translates the internal URLs the Studio hands to the browser when a public base is present: `fetch`,
 * `XMLHttpRequest`, `EventSource`, `WebSocket`, workers, `FontFace`, `sendBeacon`, `window.open`, History entries
 * and URL attributes on media, frame, link, script and form elements. Install before anything issues requests.
 * Without the base element nothing is patched. `location.assign`/`replace` cannot be wrapped; their callers use
 * `publicUrl`. CSS `url()` set from script and `srcset` are not translated.
 */
export function installPublicBaseRouting(host: RoutingHost = window as RoutingHost): Restore {
  const base = readPublicBase(host.document);
  if (!base) return () => {};
  const rewrite = (value: string) => publicUrl(value, base);
  const rewriteLink = (value: string) => publicLinkUrl(value, base);
  const rewriteInput = (value: unknown): unknown => {
    if (typeof value === 'string') return rewrite(value);
    if (value instanceof host.URL) return publicUrlObject(value, base);
    return value;
  };
  const restores: Restore[] = [];

  // Built script references (studio/vite.config.ts renderStudioBuiltUrl) resolve through this hook.
  const globals = host as unknown as { __odAssetUrl?: (file: string) => string };
  const assetHook = (file: string) => assetPath(`/${file}`, base);
  globals.__odAssetUrl = assetHook;
  restores.push(() => { if (globals.__odAssetUrl === assetHook) delete globals.__odAssetUrl; });

  if (typeof host.fetch === 'function') {
    const original = host.fetch;
    const wrapped: typeof fetch = (input, init) => {
      if (input instanceof host.Request) {
        const next = rewrite(input.url);
        return original.call(host, next === input.url ? input : new host.Request(next, input), init);
      }
      return original.call(host, rewriteInput(input) as RequestInfo | URL, init);
    };
    host.fetch = wrapped;
    restores.push(() => { if (host.fetch === wrapped) host.fetch = original; });
  }

  if (host.XMLHttpRequest) {
    const proto = host.XMLHttpRequest.prototype;
    const open = proto.open;
    proto.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      return (open as (...args: unknown[]) => void).call(this, method, rewriteInput(url), ...rest);
    } as typeof proto.open;
    restores.push(() => { proto.open = open; });
  }

  for (const name of ['EventSource', 'WebSocket', 'Worker', 'SharedWorker'] as const) {
    const Original = host[name] as unknown as (new (url: string | URL, options?: unknown) => object) | undefined;
    if (typeof Original !== 'function') continue;
    // Only the URL argument changes; prototype, constants and instanceof stay those of the native constructor.
    const Wrapped: typeof Original = new Proxy(Original, {
      construct(target, args: unknown[], newTarget): object {
        const [url, ...rest] = args;
        return Reflect.construct(target, [rewriteInput(url), ...rest], newTarget === Wrapped ? target : newTarget) as object;
      },
    });
    (host as unknown as Record<string, unknown>)[name] = Wrapped;
    restores.push(() => { if ((host as unknown as Record<string, unknown>)[name] === Wrapped) (host as unknown as Record<string, unknown>)[name] = Original; });
  }

  // Project fonts load through `new FontFace(family, 'url("/api/projects/...")')`, outside element attributes.
  if (typeof host.FontFace === 'function') {
    const Original = host.FontFace;
    const rewriteSource = (source: unknown) => typeof source === 'string'
      ? source.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (_match, quote: string, url: string) => `url(${quote}${rewrite(url)}${quote})`)
      : source;
    const Wrapped: typeof Original = new Proxy(Original, {
      construct(target, args: unknown[], newTarget): object {
        const [family, source, ...rest] = args;
        return Reflect.construct(target, [family, rewriteSource(source), ...rest], newTarget === Wrapped ? target : newTarget) as object;
      },
    });
    host.FontFace = Wrapped;
    restores.push(() => { if (host.FontFace === Wrapped) host.FontFace = Original; });
  }

  const navigatorRef = host.navigator as Navigator | undefined;
  if (navigatorRef && typeof navigatorRef.sendBeacon === 'function') {
    const beacon = navigatorRef.sendBeacon;
    const wrapped = (url: string | URL, data?: BodyInit | null) => beacon.call(navigatorRef, rewriteInput(url) as string | URL, data);
    navigatorRef.sendBeacon = wrapped;
    restores.push(() => { if (navigatorRef.sendBeacon === wrapped) navigatorRef.sendBeacon = beacon; });
  }

  if (typeof host.open === 'function') {
    const open = host.open;
    const wrapped = (url?: string | URL, ...rest: unknown[]) =>
      (open as (...args: unknown[]) => Window | null).call(host, url === undefined ? url : rewriteLink(String(url)), ...rest);
    host.open = wrapped as typeof host.open;
    restores.push(() => { if (host.open === wrapped) host.open = open; });
  }

  if (host.History) {
    const proto = host.History.prototype;
    for (const method of ['pushState', 'replaceState'] as const) {
      const original = proto[method];
      proto[method] = function (this: History, data: unknown, unused: string, url?: string | URL | null) {
        return original.call(this, data, unused, url == null ? url : rewriteInput(url) as string | URL);
      };
      restores.push(() => { proto[method] = original; });
    }
  }

  // Prototypes are taken from elements of this document, so the patches apply to its own realm.
  const doc = host.document;
  const elementProto = owningPrototype(Object.getPrototypeOf(doc.createElement('a')), 'setAttribute') as Element | null;
  if (elementProto) {
    const setAttribute = elementProto.setAttribute;
    elementProto.setAttribute = function (this: Element, name: string, value: string) {
      const attribute = String(name).toLowerCase();
      const rewritten = URL_ATTRIBUTES.has(attribute) && URL_ATTRIBUTE_ELEMENTS.has(this.tagName) && typeof value === 'string'
        ? rewriteLink(value)
        : value;
      return setAttribute.call(this, name, rewritten);
    };
    restores.push(() => { elementProto.setAttribute = setAttribute; });
  }
  // `video` and `audio` share their media prototype; patch each owning prototype and property once.
  const patched = new Map<object, Set<string>>();
  for (const [tag, properties] of ELEMENT_URL_PROPERTIES) {
    for (const property of properties) {
      const proto = owningPrototype(Object.getPrototypeOf(doc.createElement(tag)), property);
      if (!proto || patched.get(proto)?.has(property)) continue;
      patched.set(proto, (patched.get(proto) ?? new Set()).add(property));
      const restore = patchProperty(proto, property, rewriteLink);
      if (restore) restores.push(restore);
    }
  }

  return () => { for (const restore of restores.reverse()) restore(); };
}
