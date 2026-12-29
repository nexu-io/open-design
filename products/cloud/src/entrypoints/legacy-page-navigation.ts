import { extname } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { internalStudioPath, mergedStudioPath } from '../../shared/merged-studio-path.ts';
import { isNotFoundSpaPath, isPricingRedirectPath, isSpaRoutePath } from '../../shared/spa-routes.ts';
import {
  configuredMergedSiteBase, directApplicationHost, resolveMergedSiteBase, type MergedSiteConfig,
} from '../infra/merged-site.ts';

const legacyHost = 'apps.open-design.ai';
export const studioOrigin = 'https://open-design.ai';
const blockedKeys = new Set([
  'billingreturn', 'billingreturncontext', 'authcancelled', 'odsso', 'code',
  'download', 'desktop', 'handoff', 'state', 'ogcarry',
]);

// Inspect decoded names only. Never copy credential-bearing parameters to the new origin.
function blockedParameter(name: string): boolean {
  const compact = name.replace(/[^a-z0-9]/g, '');
  return name.includes('%') || blockedKeys.has(compact) ||
    /token|ticket|authori[zs]ation|bearer|codeverifier|(?:auth2?|handoff|login|exchange|verification|sso|onetime)code/.test(compact);
}

const excludedHeaders = [
  'authorization', 'upgrade', 'range', 'transfer-encoding', 'sec-websocket-key', 'sec-websocket-version',
  'x-requested-with', 'content-disposition',
];

function acceptsHtml(accept: string): boolean {
  if (/text\/event-stream/i.test(accept)) return false;
  let html = false;
  for (const item of accept.toLowerCase().split(',')) {
    const [type, ...params] = item.split(';').map(value => value.trim());
    if (type !== 'text/html') continue;
    const weights = params.filter(param => /^q\b/.test(param));
    if (weights.length > 1) return false;
    if (weights.length) {
      const q = /^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(weights[0]);
      if (!q || Number(q[1]) === 0) return false;
    }
    html = true;
  }
  return html;
}

export function isDocumentNavigation(request: Request): boolean {
  const headers = request.headers;
  return request.method === 'GET' && !request.body &&
    headers.get('sec-fetch-mode') === 'navigate' && headers.get('sec-fetch-dest') === 'document' &&
    !excludedHeaders.some(name => headers.has(name)) &&
    (!headers.has('content-length') || headers.get('content-length') === '0') &&
    !/upgrade/i.test(headers.get('connection') ?? '') &&
    !['purpose', 'sec-purpose', 'x-purpose', 'x-moz'].some(name => /prefetch|prerender|preview/i.test(headers.get(name) ?? '')) &&
    !Array.from(headers.keys()).some(name => /^x-.*\bdesktop\b/i.test(name)) &&
    !/electron|open(?:design|motion|game)[ -]?desktop/i.test(headers.get('user-agent') ?? '') &&
    acceptsHtml(headers.get('accept') ?? '');
}

function safePath(path: string): boolean {
  if (!path.startsWith('/') || path.includes('//') || extname(path)) return false;
  try {
    const parts = path.split('/');
    return parts.every((segment, index) => {
      const decoded = decodeURIComponent(segment);
      if (index === parts.length - 1 && extname(decoded)) return false;
      return decoded !== '.' && decoded !== '..' && !/[\\/%?#\p{Cc}]/u.test(decoded);
    });
  } catch (error) {
    if (error instanceof URIError) return false;
    throw error;
  }
}

function eligiblePage(path: string, search: string): boolean {
  return isSpaRoutePath(path) && !isNotFoundSpaPath(path, search) && !isPricingRedirectPath(path);
}

// Compare the Node request target before WHATWG URL normalization can hide a dot segment or backslash.
export function legacyPageTarget(config: MergedSiteConfig, request: Request, incoming?: IncomingMessage): string | null {
  if (!config.APP_MERGED_SITE_PASSTHROUGH || !config.APP_MERGED_SITE_GATEWAY_HOST ||
      new URL(config.APP_PUBLIC_ORIGIN).origin !== 'https://' + legacyHost ||
      configuredMergedSiteBase(config, studioOrigin)?.pagePrefix !== '/studio' ||
      !directApplicationHost(request, legacyHost, incoming) || resolveMergedSiteBase(config, request) || !isDocumentNavigation(request)) return null;

  const url = new URL(request.url);
  const raw = incoming?.url ?? url.href.slice(url.origin.length);
  const split = raw.indexOf('?');
  const path = split < 0 ? raw : raw.slice(0, split);
  const search = raw.slice(path.length);
  if (path !== url.pathname || !safePath(path) || /[^\x21-\x7e]|#|%(?![a-f\d]{2})/i.test(search)) return null;
  const query = new URLSearchParams(search);
  for (const [name, value] of query) {
    const key = name.toLowerCase();
    if (blockedParameter(key) || ((key === 'embed' || key === 'hostchrome') && value === '1') ||
        (key === 'page' && value === '404')) return null;
  }

  const source = path.replace(/^\/super-agent(?=\/|$)/, '/agent');
  if (source.startsWith('/agent/') && !/^\/agent\/(?:[^/]+\/?)?$/.test(source)) return null;
  if (!eligiblePage(source, search)) return null;
  const canonical = source === '/agent' ? '/agent/' : mergedStudioPath(source);
  if (source.startsWith('/studios/') && canonical === source) return null;
  if (!eligiblePage(internalStudioPath(canonical), search)) return null;
  return studioOrigin + '/studio' + canonical + search;
}
