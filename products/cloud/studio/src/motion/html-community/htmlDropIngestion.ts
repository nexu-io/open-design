import { createZipArchive, readZipEntries, ZipError } from '../../../../shared/browser-zip';
import {
  isAllowedHtmlBundlePath,
  isIgnoredBundlePath,
  normalizeBundlePosixPath,
  treeShakeHtmlBundle,
  treeShakeHtmlBundleLazy,
  TreeShakeError,
  type LazyBundleEntry,
} from '../../../../shared/html-bundle-treeshake';
import {
  buildHtmlEmbedCode,
  buildPreparedUploadBundle,
  buildShareOnXUrl,
  emptyPreparedBundle,
  extractMetaFromHtmlText,
  formatByteSize,
  looksLikePasteableHtml,
  MAX_CLIENT_SCAN_BYTES,
  MAX_CLIENT_SCAN_FILES,
  MAX_CLIENT_UPLOAD_BYTES,
  MAX_CLIENT_UPLOAD_FILES,
  readFileBytes,
  relativePathOf,
  shouldSkipPath,
  traverseEntry,
  uint8ArrayToBase64,
  validateShakenBundle,
  WARN_BUNDLE_BYTES,
  wrapHtml5Document,
  type DropFileEntryLike,
  type PreparedClientUploadBundle,
  type PreparedClientUploadFile,
} from './htmlDropHelpers';

export {
  buildHtmlEmbedCode,
  buildShareOnXUrl,
  formatByteSize,
  looksLikePasteableHtml,
  relativePathOf,
  type PreparedClientUploadBundle,
};

type PastedHtmlAnalysis = {
  html: string;
  wrapped: boolean;
  kind: 'empty' | 'invalid' | 'full_document' | 'svg' | 'fragment' | 'jsx_warning';
  title?: string;
  description?: string;
};

type ClientBundlePreflight = {
  ok: boolean;
  kind: 'empty' | 'single_html' | 'zip' | 'folder';
  fileCount: number;
  totalBytes: number;
  entryFile: string | null;
  warnings: string[];
  blockingError: string | null;
};

const SVG_WRAP_STYLE =
  'html, body { margin: 0; min-height: 100%; display: grid; place-items: center; background: canvas; color: canvastext; } svg { max-width: min(100vw, 960px); max-height: 100vh; height: auto; }';
const FRAGMENT_WRAP_STYLE =
  '*, *::before, *::after { box-sizing: border-box; } body { margin: 0; min-height: 100vh; font-family: system-ui, -apple-system, sans-serif; background: canvas; color: canvastext; }';

/**
 * Extract files from drag-and-drop DataTransfer while preserving nested directory structure
 * via FileSystemEntry traversal when dropping folders from Finder/Explorer.
 */
export async function extractDroppedFiles(dataTransfer: DataTransfer | null): Promise<File[]> {
  if (!dataTransfer) return [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map(item => (item as unknown as { webkitGetAsEntry?: () => DropFileEntryLike | null }).webkitGetAsEntry?.())
    .filter((entry): entry is DropFileEntryLike => Boolean(entry));

  if (entries.length > 0) {
    const collected: File[] = [];
    for (const entry of entries) {
      if (collected.length >= MAX_CLIENT_SCAN_FILES) break;
      await traverseEntry(entry, '', collected);
    }
    if (collected.length > 0) return collected;
  }

  return Array.from(dataTransfer.files ?? []).filter(file => !shouldSkipPath(relativePathOf(file)));
}

function looksLikeReactOrJsx(trimmed: string): boolean {
  if (/^\s*<!doctype\b/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) return false;
  const hasModuleJsx =
    /^\s*import\s+[\s\S]{1,160}\s+from\s+['"][^'"]+['"]/m.test(trimmed)
    || /\bexport\s+(?:default\s+)?function\s+[A-Z]\w*\s*\(/.test(trimmed)
    || /\bfrom\s+['"]react['"]/.test(trimmed);
  const hasHooksWithoutScript =
    (/\buseState\s*\(/.test(trimmed) || /\buseEffect\s*\(/.test(trimmed))
    && !/<script[\s>]/i.test(trimmed);
  return hasModuleJsx || hasHooksWithoutScript;
}

function hasPastedElement(text: string): boolean {
  if (!/<[a-z]/i.test(text)) return false;
  // Fragment parsing drops document-level tags. Recognize them before parsing a large page.
  if (/<(?:html|head|body)(?:\s[^<>]*)?\/?>/i.test(text.replace(/<!--[\s\S]*?(?:-->|$)/g, ' '))) return true;
  // Keep scripts and subresources inert while checking fragments, including standalone SVG.
  const template = document.createElement('template');
  template.innerHTML = text;
  for (const element of template.content.querySelectorAll('*')) {
    if (!(element instanceof HTMLUnknownElement)) return true;
  }
  return false;
}

/**
 * Inspect pasted markup and auto-wrap HTML fragments or standalone SVGs into a responsive HTML5 document.
 */
export function normalizePastedHtmlDocument(raw: string): PastedHtmlAnalysis {
  const trimmed = raw.trim();
  if (!trimmed) return { html: '', wrapped: false, kind: 'empty' };

  const meta = extractMetaFromHtmlText(trimmed);
  if (looksLikeReactOrJsx(trimmed)) {
    return { html: trimmed, wrapped: false, kind: 'jsx_warning', ...meta };
  }
  if (!hasPastedElement(trimmed)) {
    return { html: '', wrapped: false, kind: 'invalid' };
  }
  if (/^\s*<!doctype\s+html\b/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return { html: trimmed, wrapped: false, kind: 'full_document', ...meta };
  }

  if (/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(trimmed)) {
    const inferredTitle = meta.title || 'Interactive Vector Graphic';
    return {
      html: wrapHtml5Document(inferredTitle, SVG_WRAP_STYLE, trimmed),
      wrapped: true,
      kind: 'svg',
      title: inferredTitle,
      description: meta.description,
    };
  }

  const inferredTitle =
    meta.title
    || trimmed.match(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i)?.[1]?.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    || 'Interactive HTML Creation';

  return {
    html: wrapHtml5Document(inferredTitle, FRAGMENT_WRAP_STYLE, trimmed),
    wrapped: true,
    kind: 'fragment',
    title: inferredTitle,
    description: meta.description,
  };
}

function preflightResult(
  ok: boolean,
  kind: ClientBundlePreflight['kind'],
  fileCount: number,
  totalBytes: number,
  entryFile: string | null,
  warnings: string[],
  blockingError: string | null,
): ClientBundlePreflight {
  return { ok, kind, fileCount, totalBytes, entryFile, warnings, blockingError };
}

/**
 * Instant client-side pre-flight before network upload (entry HTML, size, and bundle structure).
 */
export function inspectClientUploadBundle(files: readonly File[]): ClientBundlePreflight {
  if (files.length === 0) return preflightResult(false, 'empty', 0, 0, null, [], null);

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const warnings: string[] = [];
  const isSingleZip = files.length === 1 && /\.zip$/i.test(files[0]!.name);

  if (files.length > MAX_CLIENT_UPLOAD_FILES) {
    return preflightResult(false, 'folder', files.length, totalBytes, null, warnings, 'Upload exceeds 500 files limit');
  }
  if (totalBytes > MAX_CLIENT_UPLOAD_BYTES) {
    return preflightResult(false, isSingleZip ? 'zip' : 'folder', files.length, totalBytes, null, warnings, 'This bundle is too large. Reduce the file size and try again.');
  }

  if (isSingleZip) {
    if (totalBytes > WARN_BUNDLE_BYTES) warnings.push('Large bundle (>15 MB) may take slightly longer to upload.');
    return preflightResult(true, 'zip', 1, totalBytes, files[0]!.name, warnings, null);
  }

  const relPaths = files.map(relativePathOf);
  const htmlCandidates = relPaths
    .filter(p => /\.html?$/i.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const entryFile =
    htmlCandidates.find(p => /^index\.html?$/i.test(p))
    ?? htmlCandidates.find(p => /(?:^|\/)index\.html?$/i.test(p))
    ?? htmlCandidates[0]
    ?? null;
  const kind = files.length === 1 ? 'single_html' : 'folder';

  if (!entryFile) {
    return preflightResult(
      false,
      kind,
      files.length,
      totalBytes,
      null,
      warnings,
      'No .html entry file found. Include an index.html or upload a .zip bundle.',
    );
  }

  if (!/(?:^|\/)index\.html?$/i.test(entryFile) && files.length > 1) {
    warnings.push(`Using ${entryFile} as the entry page.`);
  }
  if (totalBytes > WARN_BUNDLE_BYTES) {
    warnings.push('Large bundle (>15 MB) may take slightly longer to upload.');
  }

  return preflightResult(true, kind, files.length, totalBytes, entryFile, warnings, null);
}

async function prepareZipUploadBundle(
  zipFile: File,
  decoder: TextDecoder,
  entryPath?: string,
): Promise<PreparedClientUploadBundle> {
  if (zipFile.size > MAX_CLIENT_SCAN_BYTES) {
    return emptyPreparedBundle('zip', 'ZIP archive is too large to process (max 200 MB).', {
      originalFileCount: 1,
      originalBytes: zipFile.size,
    });
  }

  const skippedUnsupported: Array<{ path: string; size: number }> = [];
  const rawInputPaths: string[] = [];
  let extracted: Map<string, Uint8Array>;
  try {
    const zipBytes = await readFileBytes(zipFile);
    extracted = await readZipEntries(zipBytes, {
      maxFiles: MAX_CLIENT_SCAN_FILES,
      maxExpandedBytes: MAX_CLIENT_SCAN_BYTES,
      shouldSkipPath: clean => !isAllowedHtmlBundlePath(clean),
      onSkip: (clean, uncompressedBytes) => {
        const norm = normalizeBundlePosixPath(clean);
        if (norm && !isIgnoredBundlePath(norm)) {
          rawInputPaths.push(norm);
          skippedUnsupported.push({ path: norm, size: uncompressedBytes });
        }
      },
    });
  } catch (err) {
    const errKey = err instanceof ZipError && err.code === 'ZIP_TOO_LARGE'
      ? 'ZIP archive exceeds scan limit before optimization.'
      : 'Could not read ZIP archive. Please verify the file is valid and unencrypted.';
    return emptyPreparedBundle('zip', errKey, { originalFileCount: 1, originalBytes: zipFile.size });
  }

  for (const k of extracted.keys()) rawInputPaths.push(k);

  if (extracted.size === 0) {
    return emptyPreparedBundle('zip', 'No .html entry file found inside the ZIP archive.', {
      originalFileCount: skippedUnsupported.length,
      originalBytes: zipFile.size,
    });
  }

  let shaken;
  try {
    shaken = treeShakeHtmlBundle(extracted, { requestedEntry: entryPath });
  } catch (err) {
    if (err instanceof TreeShakeError && err.code === 'MISSING_HTML_ENTRY') {
      return emptyPreparedBundle('zip', 'No .html entry file found inside the ZIP archive.', {
        originalFileCount: extracted.size + skippedUnsupported.length,
        originalBytes: [...extracted.values()].reduce((sum, b) => sum + b.byteLength, 0),
      });
    }
    return emptyPreparedBundle('zip', 'Could not read ZIP archive. Please verify the file is valid and unencrypted.');
  }

  const entryBytes = shaken.files.get(shaken.entryPath);
  const entryHtmlText = entryBytes ? decoder.decode(entryBytes) : null;
  const validated = validateShakenBundle({
    kind: 'zip',
    entryPath: shaken.entryPath,
    entryHtmlText,
    rawInputPaths,
    optimization: shaken.optimization,
    skippedUnsupported,
  });
  if (validated.error) return validated.error;

  const keptFiles: PreparedClientUploadFile[] = [...shaken.files.entries()].map(([path, bytes]) => ({ path, bytes }));
  return buildPreparedUploadBundle({
    kind: 'zip',
    entryPath: shaken.entryPath,
    entryHtmlText,
    keptFiles,
    optimization: validated.optimization,
    fallbackTitle: zipFile.name.replace(/\.zip$/i, ''),
  });
}

/**
 * Inspects a single HTML file, ZIP archive, or folder on the client and performs dependency-graph
 * tree-shaking before network transfer so only HTML-referenced assets are packaged and uploaded.
 */
export async function prepareOptimizedUploadBundle(
  files: readonly File[],
  options?: { entryPath?: string },
): Promise<PreparedClientUploadBundle> {
  if (files.length === 0) return emptyPreparedBundle('empty', null);

  const decoder = new TextDecoder('utf-8', { fatal: false });

  // Case 1: Single ZIP archive
  if (files.length === 1 && /\.zip$/i.test(files[0]!.name)) {
    return prepareZipUploadBundle(files[0]!, decoder, options?.entryPath);
  }

  // Case 2: Single HTML file
  if (files.length === 1 && /\.html?$/i.test(files[0]!.name)) {
    const htmlFile = files[0]!;
    if (htmlFile.size > MAX_CLIENT_UPLOAD_BYTES) {
      return emptyPreparedBundle('single_html', 'This bundle is too large. Reduce the file size and try again.', {
        originalFileCount: 1,
        originalBytes: htmlFile.size,
      });
    }
    const bytes = await readFileBytes(htmlFile);
    const entryHtmlText = decoder.decode(bytes);
    const relPath = normalizeBundlePosixPath(relativePathOf(htmlFile)) || 'index.html';
    const shaken = treeShakeHtmlBundle(new Map([[relPath, bytes]]), { requestedEntry: options?.entryPath });
    return buildPreparedUploadBundle({
      kind: 'single_html',
      entryPath: shaken.entryPath,
      entryHtmlText,
      keptFiles: [{ path: shaken.entryPath, bytes }],
      optimization: {
        ...shaken.optimization,
        originalFileCount: 1,
        originalBytes: bytes.byteLength,
        keptFileCount: 1,
        keptBytes: bytes.byteLength,
        removedFileCount: 0,
        removedBytes: 0,
        removedFiles: [],
      },
      defaultTitle: htmlFile.name.replace(/\.html?$/i, ''),
    });
  }

  // Case 3: Folder or multi-file drop
  const lazyEntries = new Map<string, LazyBundleEntry>();
  const rawInputPaths: string[] = [];
  const skippedUnsupported: Array<{ path: string; size: number }> = [];
  let totalScannedBytes = 0;

  for (const file of files) {
    const normPath = normalizeBundlePosixPath(relativePathOf(file));
    if (!normPath || shouldSkipPath(normPath)) continue;
    rawInputPaths.push(normPath);
    if (!isAllowedHtmlBundlePath(normPath)) {
      skippedUnsupported.push({ path: normPath, size: file.size });
      continue;
    }
    totalScannedBytes += file.size;
    if (lazyEntries.size >= MAX_CLIENT_SCAN_FILES || totalScannedBytes > MAX_CLIENT_SCAN_BYTES) {
      return emptyPreparedBundle('folder', 'Upload exceeds 5000 scanned files or 200 MB scan limit', {
        originalFileCount: lazyEntries.size + skippedUnsupported.length,
        originalBytes: totalScannedBytes,
      });
    }
    lazyEntries.set(normPath, { size: file.size, readBytes: () => readFileBytes(file) });
  }

  if (lazyEntries.size === 0) {
    return emptyPreparedBundle(
      files.length === 1 ? 'single_html' : 'folder',
      'No .html entry file found. Include an index.html or upload a .zip bundle.',
    );
  }

  let shaken;
  try {
    shaken = await treeShakeHtmlBundleLazy(lazyEntries, { requestedEntry: options?.entryPath });
  } catch (err) {
    if (err instanceof TreeShakeError && err.code === 'MISSING_HTML_ENTRY') {
      return emptyPreparedBundle(
        files.length === 1 ? 'single_html' : 'folder',
        'No .html entry file found. Include an index.html or upload a .zip bundle.',
        { originalFileCount: lazyEntries.size + skippedUnsupported.length, originalBytes: totalScannedBytes },
      );
    }
    throw err;
  }

  const entryCached = shaken.cachedBytes.get(shaken.entryPath);
  const entryOrig = shaken.sourcePathByKeptPath.get(shaken.entryPath);
  const entryBytes = entryCached ?? (entryOrig ? await lazyEntries.get(entryOrig)!.readBytes() : undefined);
  const entryHtmlText = entryBytes ? decoder.decode(entryBytes) : null;

  const validated = validateShakenBundle({
    kind: 'folder',
    entryPath: shaken.entryPath,
    entryHtmlText,
    rawInputPaths,
    optimization: shaken.optimization,
    skippedUnsupported,
  });
  if (validated.error) return validated.error;

  const keptFiles: PreparedClientUploadFile[] = [];
  for (const [keptPath, origPath] of shaken.sourcePathByKeptPath.entries()) {
    if (keptPath === shaken.entryPath && entryBytes) {
      keptFiles.push({ path: keptPath, bytes: entryBytes });
      continue;
    }
    const cached = shaken.cachedBytes.get(keptPath);
    keptFiles.push({ path: keptPath, bytes: cached ?? await lazyEntries.get(origPath)!.readBytes() });
  }
  keptFiles.sort((a, b) => a.path.localeCompare(b.path));

  return buildPreparedUploadBundle({
    kind: keptFiles.length === 1 && /\.html?$/i.test(keptFiles[0]!.path) ? 'single_html' : 'folder',
    entryPath: shaken.entryPath,
    entryHtmlText,
    keptFiles,
    optimization: validated.optimization,
  });
}

/**
 * Packages kept files after tree-shaking: a single file uploads cleanly via `files`,
 * while multi-file bundles are compressed into a deflated ZIP archive on the client.
 */
export async function packPreparedBundleForUpload(
  prepared: PreparedClientUploadBundle,
): Promise<
  | { mode: 'files'; files: Array<{ path: string; contentBase64: string }> }
  | { mode: 'zip'; zipBase64: string; packedZipBytes: number }
> {
  if (prepared.keptFiles.length === 1) {
    const only = prepared.keptFiles[0]!;
    return {
      mode: 'files',
      files: [{ path: only.path, contentBase64: uint8ArrayToBase64(only.bytes) }],
    };
  }
  const zipBytes = await createZipArchive(
    prepared.keptFiles.map(f => ({ name: f.path, data: f.bytes })),
    { deflate: true },
  );
  return {
    mode: 'zip',
    zipBase64: uint8ArrayToBase64(zipBytes),
    packedZipBytes: zipBytes.byteLength,
  };
}
