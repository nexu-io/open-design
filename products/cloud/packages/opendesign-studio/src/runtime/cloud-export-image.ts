import {
  captureHtmlForExport,
  createExportAbortError,
  exportProjectAsBrowserPdf,
  exportProjectAsBrowserPptx,
  fetchSelfContainedExportHtml,
  sanitizeExportBaseName,
  triggerBlobDownload,
  type CloudBrowserExportOptions,
} from './cloud-export';
import { dataUrlToBytes } from './pdf-writer';
import { sourceLooksLikeExportableDeck } from './speaker-notes';

/**
 * One-click programmatic PNG or JPG image download.
 * Single-screen pages & posters download directly as `.png`/`.jpg`;
 * multi-slide decks package every slide image into a `.zip`.
 */
export async function exportProjectAsBrowserImage(
  opts: CloudBrowserExportOptions & { format: 'png' | 'jpg' },
): Promise<string> {
  if (opts.signal?.aborted) throw createExportAbortError();
  opts.onProgress?.({ done: 0, total: 1, phase: 'loading' });
  const html = await fetchSelfContainedExportHtml(opts);
  const isDeck = !/\.(?:md|markdown)$/i.test(opts.filePath) && sourceLooksLikeExportableDeck(html);
  const { frames } = await captureHtmlForExport(html, {
    deck: isDeck,
    imageFormat: opts.format === 'png' ? 'png' : 'jpeg',
    paginate: false,
    signal: opts.signal,
    onProgress: opts.onProgress,
  });
  if (opts.signal?.aborted) throw createExportAbortError();
  if (frames.length === 0) {
    throw new Error('No image frames captured');
  }
  opts.onProgress?.({ done: frames.length, total: frames.length, phase: 'packaging' });

  const baseName = sanitizeExportBaseName(opts.fallbackTitle, isDeck ? 'presentation' : 'design');
  const mime = opts.format === 'png' ? 'image/png' : 'image/jpeg';

  if (frames.length === 1) {
    const bytes = dataUrlToBytes(frames[0]!.dataUrl);
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const filename = `${baseName}.${opts.format}`;
    triggerBlobDownload(new Blob([copy], { type: mime }), filename);
    return filename;
  }

  const mod = await import('jszip');
  const JSZipCtor = mod.default ?? (mod as unknown as typeof import('jszip'));
  const zip = new JSZipCtor();
  const digits = Math.max(2, String(frames.length).length);
  frames.forEach((frame, index) => {
    zip.file(`slide-${String(index + 1).padStart(digits, '0')}.${opts.format}`, dataUrlToBytes(frame.dataUrl));
  });
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  if (opts.signal?.aborted) throw createExportAbortError();
  const filename = `${baseName}-${opts.format}.zip`;
  triggerBlobDownload(zipBlob, filename);
  return filename;
}

export async function runCloudBrowserExport(
  format: 'png' | 'jpg' | 'pdf' | 'pptx',
  opts: CloudBrowserExportOptions,
): Promise<string> {
  if (format === 'png' || format === 'jpg') {
    return exportProjectAsBrowserImage({ ...opts, format });
  }
  return format === 'pdf'
    ? exportProjectAsBrowserPdf(opts)
    : exportProjectAsBrowserPptx(opts);
}
