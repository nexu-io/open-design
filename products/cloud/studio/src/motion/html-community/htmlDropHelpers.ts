import {
  extractHtmlUncompiledEntryRefs,
  isIgnoredBundlePath,
  type HtmlBundleOptimizationSummary,
} from '../../../../shared/html-bundle-treeshake';

export const MAX_CLIENT_UPLOAD_FILES = 500;
export const MAX_CLIENT_SCAN_FILES = 5000;
export const MAX_CLIENT_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_CLIENT_SCAN_BYTES = 200 * 1024 * 1024;
export const WARN_BUNDLE_BYTES = 15 * 1024 * 1024;

const IGNORED_PATH_SEGMENTS = new Set([
  '.DS_Store',
  'Thumbs.db',
  'Desktop.ini',
  'desktop.ini',
  '__MACOSX',
  '.git',
  'node_modules',
  '.venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.cache',
  '.parcel-cache',
  '.turbo',
  '.idea',
  '.vscode',
  '.svn',
  '.hg',
]);

export type DropFileEntryLike = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: DropFileEntryLike[]) => void, error?: (err: unknown) => void) => void;
  };
};

export type PreparedClientUploadFile = {
  path: string;
  bytes: Uint8Array;
};

export type PreparedClientUploadBundle = {
  ok: boolean;
  kind: 'empty' | 'single_html' | 'zip' | 'folder';
  entryFile: string | null;
  entryHtmlText: string | null;
  previewSrcDoc: string | null;
  inferredTitle?: string;
  inferredDescription?: string;
  keptFiles: PreparedClientUploadFile[];
  originalFileCount: number;
  originalBytes: number;
  keptFileCount: number;
  keptBytes: number;
  removedFileCount: number;
  removedBytes: number;
  removedFiles: string[];
  missingLocalRefs: string[];
  uncompiledSourceFiles: string[];
  warnings: string[];
  blockingErrorKey: string | null;
  blockingErrorParams?: Record<string, string | number>;
};

export function relativePathOf(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  const raw = (rel && rel.trim()) ? rel : file.name;
  return raw.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
}

function attachRelativePath(file: File, relPath: string): File {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const current = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (current === clean) return file;
  try {
    Object.defineProperty(file, 'webkitRelativePath', { value: clean, configurable: true });
  } catch {
    // fail-open: immutable File wrappers forbid redefining webkitRelativePath
  }
  return file;
}

export function shouldSkipPath(relPath: string): boolean {
  const segs = relPath.split('/');
  return segs.some(seg => !seg || IGNORED_PATH_SEGMENTS.has(seg)) || isIgnoredBundlePath(relPath);
}

function readFileEntry(entry: DropFileEntryLike): Promise<File | null> {
  return new Promise(resolve => {
    if (!entry.file) {
      resolve(null);
      return;
    }
    entry.file(file => resolve(file), () => resolve(null));
  });
}

function readAllDirectoryEntries(entry: DropFileEntryLike): Promise<DropFileEntryLike[]> {
  return new Promise(resolve => {
    const reader = entry.createReader?.();
    if (!reader) {
      resolve([]);
      return;
    }
    const collected: DropFileEntryLike[] = [];
    const readNext = () => {
      reader.readEntries(
        batch => {
          if (!batch || batch.length === 0) {
            resolve(collected);
            return;
          }
          collected.push(...batch);
          readNext();
        },
        () => resolve(collected),
      );
    };
    readNext();
  });
}

export async function traverseEntry(
  entry: DropFileEntryLike,
  prefix: string,
  out: File[],
): Promise<void> {
  if (out.length >= MAX_CLIENT_SCAN_FILES) return;
  const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (shouldSkipPath(relPath)) return;

  if (entry.isFile) {
    const file = await readFileEntry(entry);
    if (file) out.push(attachRelativePath(file, relPath));
    return;
  }

  if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      if (out.length >= MAX_CLIENT_SCAN_FILES) break;
      await traverseEntry(child, relPath, out);
    }
  }
}

export function extractMetaFromHtmlText(html: string): { title?: string; description?: string } {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
  const description = html.match(/<meta\b[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1]?.trim();
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
  };
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function wrapHtml5Document(title: string, style: string, body: string): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <title>${escapeHtmlText(title)}</title>`,
    `  <style>${style}</style>`,
    '</head>',
    '<body>',
    body,
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * Heuristic check for global Ctrl/Cmd+V HTML paste without misfiring on plain prose or URLs.
 */
export function looksLikePasteableHtml(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12 || trimmed.length > 5_000_000) return false;
  if (/^\s*<!doctype\s+html\b/i.test(trimmed)) return true;
  if (/<html[\s>]/i.test(trimmed) && /<\/html>/i.test(trimmed)) return true;
  if (/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(trimmed) && /<\/svg>/i.test(trimmed)) return true;
  const hasOpeningTag = /<(?:div|section|main|article|canvas|style|script|header|footer|h1|h2|form|table|ul|ol)\b/i.test(trimmed);
  const hasClosingTag = /<\/[a-z][a-z0-9-]*>/i.test(trimmed) || /\/>/.test(trimmed);
  return hasOpeningTag && hasClosingTag;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return '<1 KB';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 8192;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_SIZE) {
    const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + CHUNK_SIZE));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array((reader.result as ArrayBuffer) ?? new ArrayBuffer(0)));
    reader.onerror = () => reject(reader.error ?? new Error(`Failed to read ${file.name}`));
    reader.readAsArrayBuffer(file);
  });
}

export function emptyPreparedBundle(
  kind: PreparedClientUploadBundle['kind'],
  blockingErrorKey: string | null,
  extra: Partial<PreparedClientUploadBundle> = {},
): PreparedClientUploadBundle {
  return {
    ok: false,
    kind,
    entryFile: null,
    entryHtmlText: null,
    previewSrcDoc: null,
    keptFiles: [],
    originalFileCount: 0,
    originalBytes: 0,
    keptFileCount: 0,
    keptBytes: 0,
    removedFileCount: 0,
    removedBytes: 0,
    removedFiles: [],
    missingLocalRefs: [],
    uncompiledSourceFiles: [],
    warnings: [],
    blockingErrorKey,
    ...extra,
  };
}

function mergeSkippedUnsupportedSummary(
  base: HtmlBundleOptimizationSummary,
  skippedUnsupported: ReadonlyArray<{ path: string; size: number }>,
): HtmlBundleOptimizationSummary {
  if (skippedUnsupported.length === 0) return base;
  const prefix = base.unwrappedPrefix ? `${base.unwrappedPrefix}/` : null;
  const extraPaths: string[] = [];
  const extraLookup = new Set<string>();
  let extraBytes = 0;

  for (const item of skippedUnsupported) {
    extraBytes += item.size;
    const rel = prefix && item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path;
    extraPaths.push(rel);
    extraLookup.add(rel);
    extraLookup.add(rel.toLowerCase());
  }

  const mergedRemoved = [...new Set([...base.removedFiles, ...extraPaths])].sort((a, b) => a.localeCompare(b));
  const filteredMissing = base.missingLocalRefs.filter(rawRef => {
    const clean = rawRef.split(/[?#]/)[0]?.replace(/^\.?\//, '').trim() ?? '';
    return clean && !extraLookup.has(clean) && !extraLookup.has(clean.toLowerCase());
  });

  return {
    ...base,
    originalFileCount: base.originalFileCount + skippedUnsupported.length,
    originalBytes: base.originalBytes + extraBytes,
    removedFileCount: base.removedFileCount + skippedUnsupported.length,
    removedBytes: base.removedBytes + extraBytes,
    removedFiles: mergedRemoved.slice(0, 200),
    missingLocalRefs: filteredMissing,
  };
}

export function validateShakenBundle(params: {
  kind: 'zip' | 'folder';
  entryPath: string;
  entryHtmlText: string | null;
  rawInputPaths: readonly string[];
  optimization: HtmlBundleOptimizationSummary;
  skippedUnsupported: ReadonlyArray<{ path: string; size: number }>;
}): { optimization: HtmlBundleOptimizationSummary; error: PreparedClientUploadBundle | null } {
  const { kind, entryPath, entryHtmlText, rawInputPaths, optimization, skippedUnsupported } = params;
  const mergedOpt = mergeSkippedUnsupportedSummary(optimization, skippedUnsupported);

  const uncompiled = entryHtmlText
    ? extractHtmlUncompiledEntryRefs(entryHtmlText, entryPath, rawInputPaths)
    : [];
  if (uncompiled.length > 0) {
    return {
      optimization: mergedOpt,
      error: emptyPreparedBundle(
        kind,
        'This bundle references uncompiled source files ({files}). Build it first and upload the output folder.',
        {
          blockingErrorParams: { files: uncompiled.slice(0, 3).join(', ') },
          uncompiledSourceFiles: uncompiled,
          originalFileCount: mergedOpt.originalFileCount,
          originalBytes: mergedOpt.originalBytes,
        },
      ),
    };
  }

  if (mergedOpt.keptFileCount > MAX_CLIENT_UPLOAD_FILES) {
    return {
      optimization: mergedOpt,
      error: emptyPreparedBundle(kind, 'Upload exceeds 500 files limit', {
        originalFileCount: mergedOpt.originalFileCount,
        originalBytes: mergedOpt.originalBytes,
      }),
    };
  }
  if (mergedOpt.keptBytes > MAX_CLIENT_UPLOAD_BYTES) {
    return {
      optimization: mergedOpt,
      error: emptyPreparedBundle(kind, 'This bundle is too large. Reduce the file size and try again.', {
        originalFileCount: mergedOpt.originalFileCount,
        originalBytes: mergedOpt.originalBytes,
      }),
    };
  }

  return { optimization: mergedOpt, error: null };
}

export function buildPreparedUploadBundle(params: {
  kind: PreparedClientUploadBundle['kind'];
  entryPath: string;
  entryHtmlText: string | null;
  keptFiles: PreparedClientUploadFile[];
  optimization: HtmlBundleOptimizationSummary;
  defaultTitle?: string;
  fallbackTitle?: string;
}): PreparedClientUploadBundle {
  const { kind, entryPath, entryHtmlText, keptFiles, optimization, defaultTitle, fallbackTitle } = params;
  const meta = entryHtmlText ? extractMetaFromHtmlText(entryHtmlText) : {};
  const entryBase = entryPath.split('/').pop() ?? entryPath;
  const inferredTitle =
    meta.title
    || defaultTitle
    || entryBase.replace(/\.html?$/i, '')
    || fallbackTitle
    || '';

  const warnings: string[] = [];
  if (optimization.keptBytes > WARN_BUNDLE_BYTES) {
    warnings.push('Large bundle (>15 MB) may take slightly longer to upload.');
  }

  return {
    ok: true,
    kind,
    entryFile: entryPath,
    entryHtmlText,
    previewSrcDoc: keptFiles.length === 1 ? entryHtmlText : null,
    inferredTitle,
    inferredDescription: meta.description,
    keptFiles,
    originalFileCount: optimization.originalFileCount,
    originalBytes: optimization.originalBytes,
    keptFileCount: optimization.keptFileCount,
    keptBytes: optimization.keptBytes,
    removedFileCount: optimization.removedFileCount,
    removedBytes: optimization.removedBytes,
    removedFiles: optimization.removedFiles,
    missingLocalRefs: optimization.missingLocalRefs,
    uncompiledSourceFiles: [],
    warnings,
    blockingErrorKey: null,
  };
}

export function buildHtmlEmbedCode(url: string, title: string): string {
  const safeTitle = escapeHtmlText(title || 'Interactive HTML Creation');
  const safeUrl = escapeHtmlText(url);
  return `<iframe src="${safeUrl}" title="${safeTitle}" width="100%" height="560" style="border:0;border-radius:12px;" loading="lazy" allowfullscreen></iframe>`;
}

export function buildShareOnXUrl(url: string, title: string): string {
  const params = new URLSearchParams({
    text: title ? `Check out "${title}" built & hosted on OpenDesign Explore` : 'Check out this live HTML creation on OpenDesign Explore',
    url,
  });
  return `https://twitter.com/intent/tweet?${params.toString()}`;
}
