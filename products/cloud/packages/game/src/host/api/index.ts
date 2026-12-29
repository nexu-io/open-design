import { shellFetch, type ShellSdk } from '@opendesignai/shell-sdk';
import { createWriteGuard } from './writes.ts';
import { gameExportDownload } from '../../../../../shared/game-export-download.ts';
import type { GameHost } from '../types.ts';
import { uploadChatFile } from './upload.ts';
import { apiRelativePath, apiUrl, serviceFor } from './paths.ts';

type ApiOptions = Pick<GameHost, 'account' | 'signal'> & {
  sdk: Pick<ShellSdk, 'fetch'>;
  origin: string;
  standalone?: boolean;
  openStream?: (url: URL) => EventSource;
};

export function createGameApi({ sdk, account, signal, origin, standalone, openStream = url => new EventSource(url) }: ApiOptions): GameHost['api'] {
  signal.throwIfAborted();
  const writes = createWriteGuard();
  const send = sdk.fetch ?? shellFetch;
  let generation = new AbortController();
  const off = account.subscribe(() => {
    const old = generation;
    generation = new AbortController();
    old.abort();
  });
  signal.addEventListener('abort', off, { once: true });

  function gateway(target: URL): URL {
    const relative = apiRelativePath(target.pathname);
    if (target.origin !== origin || !relative || target.username || target.password) {
      throw new Error('Expected a same-origin Game API URL');
    }
    // The independent hosted build reads the backend URL in the generated manifest directly.
    if (standalone && /^\/cloud-api\/games\/locales\/[a-f0-9]{64}\.json$/.test(target.pathname)) return target;
    target.pathname = apiUrl(relative);
    return target;
  }

  return {
    writes,
    url(service, path) {
      const target = new URL(apiUrl(path), origin);
      if (serviceFor(apiRelativePath(target.pathname)!) !== service) throw new Error('Wrong Game service');
      return target;
    },
    async request(input, init) {
      const request = input instanceof Request ? input : undefined;
      const raw = request?.url ?? String(input);
      if (raw.startsWith('/') && apiRelativePath(raw)) apiUrl(raw);
      const url = new URL(raw, origin);
      const caller = init?.signal ?? request?.signal;
      const scope = AbortSignal.any([signal, generation.signal, ...(caller ? [caller] : [])]);
      scope.throwIfAborted();
      const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
      let response: Response;
      if (url.origin === origin && apiRelativePath(url.pathname)) {
        const target = gateway(url);
        const path = apiRelativePath(target.pathname)!;
        const guarded = !['GET', 'HEAD'].includes(method) && /^\/(?:super-agent|assets)(?:\/|$)/.test(path);
        if (guarded && !account.owner()) throw new Error('Game account required');
        if (method === 'GET' && /^\/games\/[^/]+\/export$/.test(path) && target.searchParams.get('report') !== '1') {
          // Existing ZIP consumers expect a Response. Only the JSON report goes through the shell.
          target.searchParams.set('report', '1');
          const report = await send(target, { mode: 'same-origin', cache: 'no-store', redirect: 'error', signal: scope });
          scope.throwIfAborted();
          if (!report.ok) return report;
          const download = gameExportDownload.request(await report.json(), origin);
          scope.throwIfAborted();
          response = await shellFetch(download.url, { ...download.init, signal: scope });
        } else if (path === '/super-agent/uploads' && method === 'POST') {
          if (!(init?.body instanceof Blob)) throw new Error('Expected a Game attachment file');
          response = await writes.track(uploadChatFile(send, target, init.body, new Headers(init.headers ?? request?.headers), scope), scope);
        } else {
          const mapped = request ? new Request(target, request) : target;
          const sent = send(mapped, { ...init, mode: 'same-origin', signal: scope });
          response = await (guarded ? writes.track(sent, scope) : sent);
        }
      } else {
        // Sample media, signed assets and files within a package are reads only.
        const mode = init?.mode ?? request?.mode;
        if ((mode === 'same-origin' && url.origin !== origin)
          || !['GET', 'HEAD'].includes(method) || !['http:', 'https:', 'blob:', 'data:'].includes(url.protocol)
          || url.username || url.password || (url.origin === origin && /^\/(?:api|auth|.*-api)(?:\/|$)/.test(url.pathname))) {
          throw new Error('Unsupported Game resource');
        }
        const proof = new Headers(init?.headers ?? request?.headers).get(gameExportDownload.header);
        const download = proof && method === 'GET' ? gameExportDownload.request({ downloadUrl: url.href, downloadProof: proof }, origin) : null;
        response = await shellFetch(url, download ? { ...download.init, signal: scope } : {
          method, signal: scope, credentials: 'omit', referrerPolicy: 'no-referrer',
          cache: init?.cache ?? request?.cache, mode, redirect: init?.redirect ?? request?.redirect,
        });
      }
      scope.throwIfAborted();
      return response;
    },
    events(url, onData, onFailure) {
      const scope = AbortSignal.any([signal, generation.signal]);
      scope.throwIfAborted();
      const source = openStream(gateway(new URL(url)));
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        scope.removeEventListener('abort', close);
        for (const name of names) source.removeEventListener(name, onData as EventListener);
        source.onerror = null;
        source.close();
      };
      const names = ['message', 'chat', 'chat-patch'];
      for (const name of names) source.addEventListener(name, onData as EventListener);
      source.onerror = onFailure;
      scope.addEventListener('abort', close, { once: true });
      return close;
    },
  };
}
