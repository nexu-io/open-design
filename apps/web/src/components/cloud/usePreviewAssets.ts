import { useEffect, useState } from 'react';
import type { CloudProjectContext } from '../../collab/cloud-project';
import { collectPreviewAssetPaths, rewriteInlinedCssAssetRefs } from '../file-viewer-preview-assets';

// Never use the original Content-Type for a same-origin blob. In particular, an
// SVG opened in a separate tab must not execute as a document in the app origin.
const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
  otf: 'font/otf', ttf: 'font/ttf',
};

// The shared URL rewriter preserves cache-busting query strings. Put them in a
// fragment because a query changes a blob's identity and makes Chromium reject it.
export function assetUrl(url?: string) {
  return url?.startsWith('blob:') ? url + '#' : url ?? 'about:blank';
}

export function usePreviewAssets({ client, project: { projectId } }: CloudProjectContext,
  versionId: string | undefined, paths: Set<string>, names: string[]) {
  const key = JSON.stringify([projectId, versionId, names]);
  const [loaded, setLoaded] = useState<{ key: string; urls: Map<string, string> }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const urls = new Map<string, string>();
    const styles = new Map<string, string>();
    const queue: string[] = JSON.parse(key)[2];
    const seen = new Set(queue);
    const read = (name: string) => client.readPreviewFile(projectId, name, { versionId, signal });
    async function load(name: string) {
      const ext = name.split('.').pop()!.toLowerCase();
      if (ext === 'css') {
        const text = await (await read(name)).text();
        styles.set(name, text);
        for (const asset of collectPreviewAssetPaths(text, name, paths)) {
          if (paths.has(asset) && !seen.has(asset)) {
            seen.add(asset);
            queue.push(asset);
          }
        }
      } else if (ext === 'svg') {
        const text = await (await read(name)).text();
        urls.set(name, 'data:image/svg+xml,' + encodeURIComponent(text).replaceAll("'", '%27'));
      } else if (Object.hasOwn(types, ext)) {
        const bytes = await (await read(name)).arrayBuffer();
        if (!signal.aborted) urls.set(name, URL.createObjectURL(new Blob([bytes], { type: types[ext] })));
      }
    }
    async function worker() {
      while (!signal.aborted && queue.length) {
        const name = queue.shift()!;
        try { await load(name); } catch { /* Unavailable files stay blocked by the frame CSP. */ }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker)).then(() => {
      if (signal.aborted) return;
      for (const [name, text] of styles) {
        const css = rewriteInlinedCssAssetRefs(text, name, paths, asset => assetUrl(urls.get(asset)));
        urls.set(name, URL.createObjectURL(new Blob([css], { type: 'text/css' })));
      }
      setLoaded({ key, urls });
    });
    return () => {
      controller.abort();
      for (const url of urls.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [client, projectId, versionId, key, paths]);
  return loaded?.key === key ? loaded.urls : undefined;
}
