import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import type { Env, Hono } from 'hono';
import type { OutgoingHttpHeader, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { findMediaStudio } from '../../shared/studio-catalog.ts';
import { workspacePageName } from '../../shared/workspace-page-name.ts';

const internal = 'x-od-studio-shell';
const reserved = [internal, 'x-od-desktop-privilege'];
// The older /design and /cinema scene paths redirect here and never render a document.
const media = new Set<string>();
for (const id of ['design', 'cinema']) {
  for (const scene of findMediaStudio(id)?.scenes ?? []) media.add('/create/' + scene);
}

export function isStudioShellPage({ pathname, search }: URL): boolean {
  const home = pathname === '/';
  if (home ? workspacePageName(new URLSearchParams(search), '') !== 'agent' : !media.has(pathname)) return false;
  const seen = new Set<string>();
  for (const pair of search ? search.slice(1).split('&') : []) {
    const key = pair.slice(0, pair.indexOf('='));
    if (seen.has(key) || !(/^utm_(?:source|medium|campaign|term|content)=[\w.~-]+$/.test(pair)
      || (!home && pair === 'tab=library'))) return false;
    seen.add(key);
  }
  return true;
}

export function installStudioShell<E extends Env>(app: Hono<E>) {
  // Bind the declaration to the rendered body across middleware that copies Response objects.
  const rendered = new WeakSet<ReadableStream>();
  const dispatch = app.fetch;
  app.fetch = async (request, ...args) => {
    const response = await dispatch(request, ...args);
    if (response === RESPONSE_ALREADY_SENT) return response;
    const approved = response.status === 200 && response.body && rendered.has(response.body)
      && new URL(request.url).pathname !== '/studio' && !reserved.some(name => request.headers.has(name));
    if (!approved && !reserved.some(name => response.headers.has(name))) return response;
    const result = new Response(response.body, response);
    for (const name of reserved) result.headers.delete(name);
    if (approved) result.headers.set(internal, 'v1');
    return result;
  };
  return (url: URL, response: Response) => {
    if (response.status === 200 && response.body && isStudioShellPage(url)) rendered.add(response.body);
  };
}

// The streaming bridge writes directly to Node before the Fetch middleware can inspect its headers.
export function stripBridgeDeclarations(outgoing: ServerResponse) {
  type Fields = OutgoingHttpHeaders | OutgoingHttpHeader[];
  const write = outgoing.writeHead.bind(outgoing);
  outgoing.writeHead = function (status: number, message?: string | Fields, fields?: Fields) {
    for (const name of reserved) outgoing.removeHeader(name);
    const headers = typeof message === 'string' ? fields : message ?? fields;
    const clean = Array.isArray(headers)
      ? headers.filter((_, i) => !reserved.includes(String(headers[i - i % 2]).toLowerCase()))
      : headers && Object.fromEntries(Object.entries(headers).filter(([key]) => !reserved.includes(key.toLowerCase())));
    return typeof message === 'string' ? write(status, message, clean) : write(status, clean);
  };
}
