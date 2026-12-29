import { createHash } from 'node:crypto';
import { CloudError } from '../../contracts/errors.ts';
import type { VirtualFileRecord, VirtualProjectReader } from '../virtual-project-store.ts';

// Keep the project inventory independent of the amount of text a single page consumes.
export const PREVIEW_PREFETCH_BYTES = 64 * 1024 * 1024;
export const MAX_PREVIEW_SOURCE_BYTES = 192 * 1024 * 1024;

export function previewSizeError(): CloudError {
  return new CloudError('ASSET_TOO_LARGE', 'This page exceeds the 192 MiB preview limit.', { status: 413 });
}

// Count each mount and stylesheet import, even when they share one source blob.
export function previewInlineBudget() {
  let remaining = MAX_PREVIEW_SOURCE_BYTES;
  return (text: string) => {
    remaining -= Buffer.byteLength(text);
    if (remaining < 0) throw previewSizeError();
  };
}

// A discovery pass can stop before script compilation and font fetching.
type DiscoverSiblings = (files: readonly VirtualFileRecord[]) => void;
const discovering = new WeakMap<VirtualProjectReader, DiscoverSiblings>();
export function hasPendingPreviewSources(reader: VirtualProjectReader) {
  return discovering.has(reader);
}

export function discoverPreviewSiblings(reader: VirtualProjectReader, files: readonly VirtualFileRecord[]) {
  discovering.get(reader)?.(files);
}

// The compiler only needs the identity of a large data URL. Restore the original bytes
// after the last DOM pass. Content-based markers keep scene fingerprints deterministic.
const dataUrl = /data:(?:image|font)\/[\w.+-]+;base64,([a-z0-9+/]+=*)/gi;
const marker = /data:(?:image|font)\/[\w.+-]+;base64,omPreview([a-f0-9]{64})=/gi;

export async function withPreviewSources(
  project: VirtualProjectReader,
  load: (file: VirtualFileRecord) => Promise<string>,
  build: (reader: VirtualProjectReader) => Promise<string | null>,
): Promise<string | null> {
  const sources = new Map<string, string>();
  const prepared = new Map<string, string>();
  const pending = new Map<string, VirtualFileRecord>();
  const payloads = new Map<string, string>();
  let bytes = 0;
  let mediaBytes = 0;
  function remember(file: VirtualFileRecord, source: string) {
    bytes += Buffer.byteLength(source);
    if (bytes > MAX_PREVIEW_SOURCE_BYTES) throw previewSizeError();
    sources.set(file.path, source);
    return source;
  }

  function prepare(file: VirtualFileRecord, source: string) {
    if (/\.(?:html?|css)$/i.test(file.path) && source.length >= 64 * 1024) {
      source = source.replace(dataUrl, (url: string, body: string) => {
        if (body.length < 64 * 1024) return url;
        // Keep ordinary embedded assets in the original scene fingerprint.
        mediaBytes += body.length;
        if (mediaBytes <= 8 * 1024 * 1024) return url;
        const digest = createHash('sha256').update(url).digest('hex');
        payloads.set(digest, url);
        return url.slice(0, url.length - body.length) + 'omPreview' + digest + '=';
      });
    }
    prepared.set(file.path, source);
    return source;
  }

  // A declaration may be rejected before reading all its inputs. Only queue
  // speculative siblings that fit alongside the files already needed.
  function discoverSiblings(files: readonly VirtualFileRecord[]) {
    let size = bytes;
    for (const file of pending.values()) size += file.sizeBytes;
    for (const file of files) {
      if (!file.isText || sources.has(file.path) || pending.has(file.path)) continue;
      size += file.sizeBytes;
      if (size > MAX_PREVIEW_SOURCE_BYTES) break;
      pending.set(file.path, file);
    }
  }

  const reader: VirtualProjectReader = {
    projectId: project.projectId, projectName: project.projectName, templateId: project.templateId,
    revision: project.revision,
    listFiles: () => project.listFiles(),
    exists: path => project.exists(path),
    getFile: path => project.getFile(path),
    getBlobMetadata: path => project.getBlobMetadata(path),
    readText(path) {
      const file = project.getFile(path);
      if (!file?.isText) return project.readText(path);
      const known = prepared.get(file.path);
      if (known !== undefined) return known;
      const cached = sources.get(file.path);
      if (cached !== undefined) return prepare(file, cached);
      const text = project.readText(path);
      if (text === null) {
        // Leave a hole so the compiler can discover sibling dependencies in the same pass.
        discovering.set(reader, discoverSiblings);
        pending.set(file.path, file);
        return null;
      }
      return prepare(file, remember(file, text));
    },
  };

  // Hydrate only from this authorized revision. Bound both bytes and concurrent reads.
  for (;;) {
    // A later pass may discover an earlier nested import. Replay the media budget
    // in document order, counting each source once, independently of batch order.
    prepared.clear();
    payloads.clear();
    mediaBytes = 0;
    const html = await build(reader);
    if (pending.size) {
      const files = [...pending.values()];
      if (files.reduce((size, file) => size + file.sizeBytes, bytes) > MAX_PREVIEW_SOURCE_BYTES) throw previewSizeError();
      for (let i = 0; i < files.length; i += 8) {
        const batch = files.slice(i, i + 8);
        const contents = await Promise.all(batch.map(file => load(file)));
        batch.forEach((file, index) => remember(file, contents[index]));
      }
      pending.clear();
      discovering.delete(reader);
      continue;
    }
    if (!html || !payloads.size) return html;
    let size = Buffer.byteLength(html);
    return html.replace(marker, (match: string, key: string) => {
      const url = payloads.get(key);
      if (!url) return match;
      size += url.length - match.length;
      if (size > MAX_PREVIEW_SOURCE_BYTES) throw previewSizeError();
      return url;
    });
  }
}
