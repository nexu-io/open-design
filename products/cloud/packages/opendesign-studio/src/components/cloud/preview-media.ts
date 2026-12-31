import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { useLayoutEffect, type RefObject } from 'react';
import { DESIGN_MEDIA_TYPES } from '../../../../../shared/design-asset-import';
import type { DesignCloudClient } from '../../providers/design-cloud-client';
import { resolveRelativeAssetPath, rootRelativeProjectAssetPath } from '../file-viewer-preview-assets';

interface MediaFile {
  path: string;
  type: string;
}

// Only replace real player sources. Keep file selection on the host, including
// for legacy imports where neither the manifest nor the response has a MIME type.
export function preparePreviewMedia(html: string, owner: string, paths: ReadonlySet<string>) {
  const files: MediaFile[] = [];
  if (!/<(?:audio|video)\b/i.test(html)) return { markup: html, files };
  const indices = new Map<string, number>();
  const edits: Array<{ start: number; end: number; index: number; fragment: string }> = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(html, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node)) continue;
    const parent = node.parentNode;
    const player = node.tagName === 'source' && parent && 'tagName' in parent ? parent.tagName : node.tagName;
    if (player !== 'video' && player !== 'audio') continue;
    const src = node.attrs.find(attr => attr.name === 'src')?.value;
    const location = node.sourceCodeLocation?.attrs?.src;
    if (!src || !location) continue;
    const path = rootRelativeProjectAssetPath(src, paths) ?? resolveRelativeAssetPath(owner, src);
    if (!path || !paths.has(path)) continue;
    const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase();
    if (!ext || !Object.hasOwn(DESIGN_MEDIA_TYPES, ext)) continue;
    let index = indices.get(path);
    if (index === undefined) {
      index = files.length;
      indices.set(path, index);
      files.push({ path, type: DESIGN_MEDIA_TYPES[ext]! });
    }
    const hash = src.indexOf('#');
    const fragment = hash < 0 ? '' : src.slice(hash).trimEnd().replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    edits.push({ start: location.startOffset, end: location.endOffset, index, fragment });
  }
  let markup = '';
  let cursor = 0;
  for (const { start, end, index, fragment } of edits.sort((a, b) => a.start - b.start)) {
    markup += html.slice(cursor, start) + `data-od-media="${index}"`;
    if (fragment) markup += ` data-od-media-fragment="${fragment}"`;
    cursor = end;
  }
  return { markup: markup + html.slice(cursor), files };
}

// Both srcdoc and the isolated runner have an opaque origin. Blob URLs must be
// created in that document, not in Studio's storage partition.
export function previewMediaScript(id: string) {
  return `<script data-od-preview-media>
addEventListener('DOMContentLoaded', () => {
  const { port1, port2 } = new MessageChannel();
  const urls = [];
  port1.onmessage = ({ data: { index, blob } }) => {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    for (const el of document.querySelectorAll(':is(video,audio,source)[data-od-media="' + index + '"]')) {
      el.src = url + (el.getAttribute('data-od-media-fragment') || '');
      if (el.localName === 'source') {
        const player = el.parentElement;
        if (player && (player.readyState === 0 || player.error)) player.load();
      }
    }
  };
  addEventListener('pagehide', () => {
    port1.close();
    for (const url of urls) URL.revokeObjectURL(url);
  }, { once: true });
  parent.postMessage({ type: 'od:preview-media', id: '${id}' }, '*', [port2]);
}, { once: true });
</script>`;
}

export function usePreviewMedia(
  frame: RefObject<HTMLIFrameElement | null>,
  client: DesignCloudClient,
  media: { id: string; projectId: string; versionId?: string; files: MediaFile[] } | undefined,
  documentKey: string | undefined,
  reloadSeq: number,
) {
  useLayoutEffect(() => {
    const element = frame.current;
    if (!media || !element || !documentKey) return;
    let disconnect: (() => void) | undefined;
    const connect = (event: MessageEvent) => {
      if (event.source !== element.contentWindow || event.origin !== 'null') return;
      if (event.data?.type !== 'od:preview-media' || event.data.id !== media.id || !event.ports[0]) return;
      // A srcdoc reload creates a new channel in the same iframe.
      disconnect?.();
      const port = event.ports[0];
      const controller = new AbortController();
      const { signal } = controller;
      disconnect = () => {
        controller.abort();
        port.close();
      };
      // Deliver each file as it arrives, without blocking the page or retaining
      // media in the multi-document image cache.
      const { projectId, versionId, files } = media;
      const queue = files.entries();
      async function worker() {
        for (const [index, file] of queue) {
          if (signal.aborted) return;
          try {
            const response = await client.readPreviewFile(projectId, file.path, { versionId, signal });
            const blob = await response.blob();
            if (!signal.aborted) port.postMessage({ index, blob: blob.slice(0, blob.size, file.type) });
          } catch {
            // fail-open: an unavailable source must not prevent the other players from loading.
            if (signal.aborted) return;
          }
        }
      }
      for (let i = 0; i < Math.min(4, files.length); i++) void worker();
    };
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      disconnect?.();
    };
  }, [frame, client, media, documentKey, reloadSeq]);
}
