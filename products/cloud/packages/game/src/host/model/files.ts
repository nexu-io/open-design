import { readPreviewBytes, type GameAssetPreviewProps } from '../../../../../studio/src/motion/gameAssetPreview/formats.ts';
import { resolveGltfResources, gltfGuidance } from '../../../../../studio/src/motion/gameAssetPreview/gltfResources.js';
import { apiRelativePath, validGatewayPath } from '../api/paths.ts';
import type { BoundGameHost } from '../types.ts';

const MiB = 1024 ** 2;
type Host = Pick<BoundGameHost, 'api' | 'route'>;

function remote(value: string, origin: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin === origin || url.username || url.password || url.hash) {
    throw new Error('Invalid preview origin');
  }
  return url;
}

export async function ticket(host: Host, source: string, signal: AbortSignal) {
  const { origin } = host.route.current();
  const url = new URL(source, origin);
  const path = apiRelativePath(url.pathname);
  if (url.origin !== origin || url.username || url.password || !path || !validGatewayPath(path) ||
    !(/^\/assets\/[\w.-]+\/versions\/[\w.-]+\/(file|media)$/.test(path) ||
      /^\/super-agent\/uploads\/[\w.-]+$/.test(path) ||
      (path === '/super-agent/file-content' && url.searchParams.get('raw') === '1'))) {
    throw new Error('Unexpected model source');
  }
  const response = await host.api.request(host.api.url('game', '/games/model-preview-ticket'), {
    method: 'POST', body: JSON.stringify({ path: path + url.search }),
    headers: { 'Content-Type': 'application/json' }, redirect: 'error', cache: 'no-store', signal,
  });
  if ([204, 404].includes(response.status)) return;
  if (!response.ok) throw new Error('Preview unavailable');
  const { frameUrl, downloadUrl } = await response.json();
  const frame = remote(frameUrl, origin);
  if (frame.pathname !== '/model-preview/v1/index.html' || frame.search) throw new Error('Invalid preview page');
  return { frame, download: remote(downloadUrl, origin) };
}

export async function files(host: Host, props: GameAssetPreviewProps, main: URL, signal: AbortSignal) {
  async function read(url: URL, limit: number) {
    const response = await host.api.request(url, { signal, mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    return readPreviewBytes(response, signal, limit);
  }
  const model = await read(main, (/\.bvh$/i.test(props.path) ? 4 : 48) * MiB);
  const companions = new Map<string, Blob>();
  if (/\.gltf$/i.test(props.path)) {
    await resolveGltfResources(await model.arrayBuffer(), props.path, async (path: string, limit: number) => {
      signal.throwIfAborted();
      const source = props.resolveFileUrl?.(path);
      const link = source && await ticket(host, source, signal);
      if (!link) throw new Error(gltfGuidance);
      return read(link.download, limit);
    }, (path: string, blob: Blob) => { companions.set(path, blob); return path; });
  }
  signal.throwIfAborted();
  return { model, companions };
}
