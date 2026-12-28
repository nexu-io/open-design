import { lstat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { requiresPlatformResolver } from '../../../../../../packages/opentv-shared/remake-link.ts';
import { download } from './fetch.ts';
import type { Sandbox } from './runtime.ts';

async function importPage(url: string, dir: string, options: { signal: AbortSignal }) {
  const { downloadVideo } = await import('../../../remake/url-ingest.ts');
  options.signal.throwIfAborted();
  return downloadVideo(url, dir, options);
}

// Only Adapt may resolve platform pages. Other media jobs always use the pinned direct fetcher.
export async function downloadAdaptSource(s: Sandbox, raw: string, fetchFile = download, resolvePage = importPage) {
  s.signal.throwIfAborted();
  const url = URL.parse(raw);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('UNSAFE_URL');
  }
  if (/\.(mp4|mov|webm)$/i.test(url.pathname)) return fetchFile(s, raw, 'source', true);
  if (!s.config.adaptPlatformImport || url.port || !requiresPlatformResolver(url)) {
    throw new Error('EXTERNAL_SITE_UNSUPPORTED');
  }

  // The resolver validates DNS and proxies each connection, including redirects and DASH streams.
  url.hash = '';
  const file = await s.trackFiles(() => resolvePage(url.href, s.dir, { signal: s.signal }), s.config.maxBytes);
  if (dirname(file) !== s.dir) throw new Error('Invalid platform media path');
  const info = await lstat(file);
  s.signal.throwIfAborted();
  if (!info.isFile() || !info.size || info.size > s.config.maxBytes) throw new Error('Invalid platform media');
  return file;
}
