import { useEffect, useRef, useState } from 'react';
import type { CloudProjectContext } from '../../collab/cloud-project';
import type { DesignManifestFile } from '../../providers/design-cloud-client';
import { collectPreviewAssetPaths, rewriteInlinedCssAssetRefs } from '../file-viewer-preview-assets';

// Never use the original Content-Type for a same-origin blob. In particular, an
// SVG opened in a separate tab must not execute as a document in the app origin.
const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  jfif: 'image/jpeg', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
  otf: 'font/otf', ttf: 'font/ttf',
};
const rasterTypes = new Set(Object.values(types).filter(type => type.startsWith('image/')));

// The shared URL rewriter preserves cache-busting query strings. Put them in a
// fragment because a query changes a blob's identity and makes Chromium reject it.
export function assetUrl(url?: string) {
  return url?.startsWith('blob:') ? url + '#' : url ?? 'about:blank';
}

export function usePreviewAssets({ client, project: { projectId } }: CloudProjectContext,
  versionId: string | undefined, manifest: DesignManifestFile[], names: string[],
  beforeCommit?: () => void) {
  const key = JSON.stringify([projectId, versionId, names]);
  const [loaded, setLoaded] = useState<{ key: string; urls: Map<string, string>; cssByUrl: Map<string, string> }>();
  const beforeCommitRef = useRef(beforeCommit);
  beforeCommitRef.current = beforeCommit;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const hints = new Map(manifest.map(file => [file.path, file.contentType?.split(';')[0]?.trim().toLowerCase()]));
    const paths = new Set(hints.keys());
    const urls = new Map<string, string>();
    const cssByUrl = new Map<string, string>();
    const styles = new Map<string, { text: string; refs: string[] }>();
    const queue: string[] = JSON.parse(key)[2];
    const seen = new Set(queue);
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
        if (!signal.aborted) urls.set(name, URL.createObjectURL(new Blob([bytes], { type })));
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
      // Only a commit that can change rendered asset URLs needs the caller to flush live edits.
      if (urls.size > 0) beforeCommitRef.current?.();
      setLoaded({ key, urls, cssByUrl });
    });
    return () => {
      controller.abort();
      for (const url of urls.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [client, projectId, versionId, key, manifest]);
  return loaded?.key === key ? loaded : undefined;
}
