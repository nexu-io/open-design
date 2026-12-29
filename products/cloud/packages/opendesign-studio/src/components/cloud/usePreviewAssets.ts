import { useEffect, useMemo, useRef, useState } from 'react';
import type { DesignCloudClient, DesignManifestFile } from '../../providers/design-cloud-client';
import { collectPreviewAssetPaths, rewriteInlinedCssAssetRefs } from '../file-viewer-preview-assets';
import { collectLocalModulePaths } from './preview-stylesheets';

// Never use the original Content-Type for a same-origin blob. In particular, an
// SVG opened in a separate tab must not execute as a document in the app origin.
const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  jfif: 'image/jpeg', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
  otf: 'font/otf', ttf: 'font/ttf',
};
const rasterTypes = new Set(Object.values(types).filter(type => type.startsWith('image/')));
// Inline binary preview assets up to 32 MiB as data URLs so `<iframe sandbox="allow-scripts">`
// (opaque `null` origin) can render project images and fonts without Chromium's cross-partition
// `blob:` URL block.
const MAX_INLINE_DATA_URL_BYTES = 32 * 1024 * 1024;
const MAX_INLINE_TEXT_DATA_BYTES = 4 * 1024 * 1024;
const textDataTypes: Record<string, string> = {
  json: 'application/json; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

export interface PreviewDataFile {
  text: string;
  contentType: string;
}

function arrayBufferToBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < view.length; offset += chunkSize) {
    binary += String.fromCharCode(...view.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export async function bytesToPreviewAssetUrl(bytes: ArrayBuffer, type: string): Promise<string> {
  if (bytes.byteLength > MAX_INLINE_DATA_URL_BYTES) {
    return URL.createObjectURL(new Blob([bytes], { type }));
  }
  if (typeof FileReader !== 'undefined') {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
            resolve(reader.result);
          } else {
            reject(new Error('FileReader did not produce a data URL'));
          }
        };
        reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
        reader.readAsDataURL(new Blob([bytes], { type }));
      });
      return dataUrl;
    } catch {
      // Fall through to pure JS base64 encoding when FileReader fails in non-browser runtimes.
    }
  }
  return `data:${type};base64,${arrayBufferToBase64(bytes)}`;
}

// The shared URL rewriter preserves cache-busting query strings. Put them in a
// fragment because a query changes a blob's identity and makes Chromium reject it.
export function assetUrl(url?: string) {
  return url?.startsWith('blob:') ? url + '#' : url ?? 'about:blank';
}

export interface LoadedPreviewAssets {
  key: string;
  urls: Map<string, string>;
  cssByUrl: Map<string, string>;
  jsByPath: Map<string, string>;
  dataByPath: Map<string, PreviewDataFile>;
}

const MAX_CLIENT_CACHE_ENTRIES = 12;
type PreviewClient = Pick<DesignCloudClient, 'readPreviewFile'>;
const clientAssetCache = new WeakMap<PreviewClient, Map<string, LoadedPreviewAssets>>();

function revokeBlobUrls(entry: Pick<LoadedPreviewAssets, 'urls'>): void {
  for (const url of entry.urls.values()) {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

function getCachedPreviewAssets(client: PreviewClient, key: string): LoadedPreviewAssets | undefined {
  const bucket = clientAssetCache.get(client);
  if (!bucket) return undefined;
  const hit = bucket.get(key);
  if (!hit) return undefined;
  bucket.delete(key);
  bucket.set(key, hit);
  return hit;
}

function setCachedPreviewAssets(client: PreviewClient, entry: LoadedPreviewAssets): void {
  let bucket = clientAssetCache.get(client);
  if (!bucket) {
    bucket = new Map();
    clientAssetCache.set(client, bucket);
  }
  const existing = bucket.get(entry.key);
  if (existing && existing !== entry) {
    revokeBlobUrls(existing);
    bucket.delete(entry.key);
  }
  bucket.set(entry.key, entry);
  while (bucket.size > MAX_CLIENT_CACHE_ENTRIES) {
    const oldestKey = bucket.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = bucket.get(oldestKey);
    bucket.delete(oldestKey);
    if (evicted) revokeBlobUrls(evicted);
  }
}

export function usePreviewAssets({ client, project: { projectId } }: { client: PreviewClient; project: { projectId: string } },
  versionId: string | undefined, manifest: DesignManifestFile[], names: string[],
  beforeCommit?: () => void) {
  const manifestSignature = useMemo(
    () => manifest.map(file => `${file.path}:${file.blobSha256}:${file.sizeBytes}`).sort().join('\n'),
    [manifest],
  );
  const key = JSON.stringify([projectId, versionId ?? '', names, manifestSignature]);
  const cachedHit = names.length > 0 ? getCachedPreviewAssets(client, key) : undefined;
  const [loaded, setLoaded] = useState<LoadedPreviewAssets | undefined>(() => cachedHit);
  const beforeCommitRef = useRef(beforeCommit);
  beforeCommitRef.current = beforeCommit;
  useEffect(() => {
    if (names.length === 0) return;
    const cached = getCachedPreviewAssets(client, key);
    if (cached) {
      setLoaded(prev => (prev === cached ? prev : cached));
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const hints = new Map(manifest.map(file => [file.path, file.contentType?.split(';')[0]?.trim().toLowerCase()]));
    const sizes = new Map(manifest.map(file => [file.path, file.sizeBytes]));
    const paths = new Set(hints.keys());
    const urls = new Map<string, string>();
    const cssByUrl = new Map<string, string>();
    const jsByPath = new Map<string, string>();
    const dataByPath = new Map<string, PreviewDataFile>();
    const styles = new Map<string, { text: string; refs: string[] }>();
    const queue: string[] = JSON.parse(key)[2];
    const seen = new Set(queue);
    let hadError = false;
    let cachedByClient = false;
    const read = (name: string) => client.readPreviewFile(projectId, name, { versionId, signal });
    async function load(name: string) {
      const ext = name.split('.').pop()!.toLowerCase();
      if (ext === 'css') {
        const text = await (await read(name)).text();
        const refs = collectPreviewAssetPaths(text, name, paths);
        styles.set(name, { text, refs });
        for (const asset of refs) {
          if (paths.has(asset) && !seen.has(asset)) {
            seen.add(asset);
            queue.push(asset);
          }
        }
      } else if (ext === 'js' || ext === 'mjs') {
        // Keep local scripts as text for sandboxed srcdoc inlining — never create a same-origin executable blob URL.
        const text = await (await read(name)).text();
        if (!signal.aborted) jsByPath.set(name, text);
        for (const dep of collectLocalModulePaths(text, name, paths)) {
          if (paths.has(dep) && !seen.has(dep)) {
            seen.add(dep);
            queue.push(dep);
          }
        }
        // Also queue local image/SVG/media assets referenced dynamically from JS (e.g. img.src or innerHTML).
        for (const candidate of paths) {
          if (seen.has(candidate)) continue;
          const candExt = candidate.split('.').pop()?.toLowerCase() ?? '';
          if (candExt !== 'svg' && !Object.hasOwn(types, candExt)) continue;
          const declaredSize = sizes.get(candidate);
          if (typeof declaredSize === 'number' && declaredSize > MAX_INLINE_DATA_URL_BYTES) continue;
          const baseName = candidate.slice(candidate.lastIndexOf('/') + 1);
          if (baseName && (text.includes(baseName) || text.includes(candidate))) {
            seen.add(candidate);
            queue.push(candidate);
          }
        }
      } else if (Object.hasOwn(textDataTypes, ext)) {
        const declaredSize = sizes.get(name);
        if (typeof declaredSize === 'number' && declaredSize > MAX_INLINE_TEXT_DATA_BYTES) return;
        const text = await (await read(name)).text();
        if (!signal.aborted && text.length <= MAX_INLINE_TEXT_DATA_BYTES) {
          dataByPath.set(name, { text, contentType: textDataTypes[ext]! });
        }
      } else if (ext === 'svg') {
        const text = await (await read(name)).text();
        urls.set(name, 'data:image/svg+xml,' + encodeURIComponent(text).replaceAll("'", '%27'));
      } else {
        // An extensionless import may have a known raster type. Never copy an arbitrary
        // manifest or response MIME type into a same-origin object URL.
        const hint = hints.get(name);
        const type = Object.hasOwn(types, ext) ? types[ext] : hint && rasterTypes.has(hint) ? hint : undefined;
        if (!type) return;
        const bytes = await (await read(name)).arrayBuffer();
        const resolvedUrl = await bytesToPreviewAssetUrl(bytes, type);
        if (!signal.aborted) {
          urls.set(name, resolvedUrl);
        } else if (resolvedUrl.startsWith('blob:')) {
          URL.revokeObjectURL(resolvedUrl);
        }
      }
    }
    async function worker() {
      while (!signal.aborted && queue.length) {
        const name = queue.shift()!;
        try { await load(name); } catch { hadError = true; /* Unavailable files stay blocked by the frame CSP. */ }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker)).then(() => {
      if (signal.aborted) return;
      // Materialize imports before their parents. A back edge in a cycle has no URL yet
      // and resolves to about:blank. Use a stack so deeply nested projects cannot overflow.
      const visited = new Set<string>();
      for (const root of styles.keys()) {
        const stack = [{ name: root, ready: false }];
        while (stack.length) {
          const { name, ready } = stack.pop()!;
          const style = styles.get(name)!;
          if (ready) {
            const rewritten = rewriteInlinedCssAssetRefs(style.text, name, paths, asset => assetUrl(urls.get(asset)));
            const url = URL.createObjectURL(new Blob([rewritten], { type: 'text/css' }));
            urls.set(name, url);
            cssByUrl.set(url, rewritten);
          } else if (!visited.has(name)) {
            visited.add(name);
            stack.push({ name, ready: true });
            for (const ref of style.refs) {
              if (styles.has(ref) && !visited.has(ref)) stack.push({ name: ref, ready: false });
            }
          }
        }
      }
      const entry: LoadedPreviewAssets = { key, urls, cssByUrl, jsByPath, dataByPath };
      if (!hadError) {
        setCachedPreviewAssets(client, entry);
        cachedByClient = true;
      }
      // Only a commit that can change rendered asset URLs needs the caller to flush live edits.
      if (urls.size > 0 || jsByPath.size > 0 || dataByPath.size > 0) beforeCommitRef.current?.();
      setLoaded(entry);
    });
    return () => {
      controller.abort();
      if (!cachedByClient) revokeBlobUrls({ urls });
    };
  }, [client, projectId, versionId, key, manifest, names.length]);
  if (names.length === 0) return undefined;
  return loaded?.key === key ? loaded : cachedHit;
}
