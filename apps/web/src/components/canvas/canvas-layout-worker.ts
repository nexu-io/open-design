import type { CanvasArtboard } from '@open-design/contracts';
import type { ProjectFile } from '../../types';
import {
  buildProjectCanvasGridLayout,
  type CanvasResolvedArtboard,
} from './canvas-viewport';

export interface CanvasGridLayoutLabels {
  images?: string;
  scripts?: string;
  texts?: string;
  fonts?: string;
  media?: string;
  files?: string;
}

/**
 * Below this file count, synchronous single-pass layout completes in <0.2ms,
 * which is faster than Worker structured-clone IPC overhead (~0.5ms).
 * Above this threshold, layout runs inside a dedicated Web Worker so the main
 * thread stays completely unblocked even for 10,000+ project assets.
 */
export const CANVAS_LAYOUT_WORKER_THRESHOLD = 1500;

const WORKER_SOURCE = `
const IMAGE_FILE_RE = /\\.(png|jpe?g|webp|gif|svg|avif)$/i;
const FONT_FILE_RE = /\\.(woff2?|ttf|otf|eot)$/i;
const SCRIPT_FILE_RE = /\\.(m?js|cjs|tsx?|jsx|py|sh|zsh|bash|css|scss|less|json|ya?ml|toml|sql|go|rs)$/i;
const TEXT_FILE_RE = /\\.(md|mdx|txt|rtf|csv|tsv|pdf|docx?|pptx?|xlsx?)$/i;
const MEDIA_FILE_RE = /\\.(mp4|mov|webm|m4v|mp3|wav|ogg|m4a|flac)$/i;

function fastStringCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function fileBasename(filePath) {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

function fileExtensionBadge(filePath) {
  const base = fileBasename(filePath);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return 'FILE';
  return base.slice(dot + 1).toUpperCase().slice(0, 6);
}

function classifyCanvasAssetKind(file) {
  if (file.kind === 'html') return 'page';
  if (file.kind === 'image' || IMAGE_FILE_RE.test(file.name)) return 'image';
  if (FONT_FILE_RE.test(file.name) || (file.mime && file.mime.startsWith('font/'))) return 'font';
  if (MEDIA_FILE_RE.test(file.name) || (file.mime && (file.mime.startsWith('video/') || file.mime.startsWith('audio/')))) return 'media';
  if (file.kind === 'code' || SCRIPT_FILE_RE.test(file.name)) return 'script';
  if (file.kind === 'text' || TEXT_FILE_RE.test(file.name)) return 'text';
  return 'file';
}

function buildArtboardChildren(artboard) {
  const isImagePrimary = Boolean(artboard.file) && IMAGE_FILE_RE.test(artboard.file);
  if (!artboard.file) return [];
  return [{
    id: artboard.id + ':' + (isImagePrimary ? 'image' : 'page') + ':primary',
    parentArtboardId: artboard.id,
    kind: isImagePrimary ? 'image' : 'page',
    file: artboard.file,
    label: artboard.title,
    x: 0,
    y: 0,
    width: Math.max(0, Math.round(artboard.width)),
    height: Math.max(0, Math.round(artboard.height)),
  }];
}

function measureUniformGridDimensions(bucket) {
  const cols = Math.max(1, Math.min(bucket.columns, bucket.files.length));
  const rows = Math.max(1, Math.ceil(bucket.files.length / cols));
  const width = bucket.padding * 2 + cols * bucket.tileWidth + (cols - 1) * bucket.gap;
  const height = bucket.padding * 2 + rows * bucket.tileHeight + (rows - 1) * bucket.gap;
  return { cols, rows, width, height };
}

function buildUniformGridArtboard(bucket, x, y, dims) {
  const { cols, rows, width, height } = dims;
  const artboard = {
    id: bucket.id,
    title: bucket.title + ' (' + bucket.files.length + ')',
    file: bucket.files[0] ? bucket.files[0].name : '',
    x,
    y,
    width,
    height,
  };
  const stepX = bucket.tileWidth + bucket.gap;
  const stepY = bucket.tileHeight + bucket.gap;
  const count = bucket.files.length;
  const children = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const file = bucket.files[i];
    const col = i % cols;
    const row = (i / cols) | 0;
    children[i] = {
      id: bucket.id + ':tile:' + i,
      parentArtboardId: bucket.id,
      kind: bucket.sectionKind,
      file: file.name,
      label: fileBasename(file.name),
      ext: fileExtensionBadge(file.name),
      size: file.size,
      x: bucket.padding + col * stepX,
      y: bucket.padding + row * stepY,
      width: bucket.tileWidth,
      height: bucket.tileHeight,
    };
  }
  return {
    artboard,
    children,
    isAssetGrid: true,
    sectionKind: bucket.sectionKind,
    gridMeta: {
      cols,
      rows,
      tileWidth: bucket.tileWidth,
      tileHeight: bucket.tileHeight,
      gap: bucket.gap,
      padding: bucket.padding,
    },
  };
}

function buildLayout(manifestArtboards, projectFiles, labels) {
  const resolved = [];
  const coveredFiles = new Set();
  let maxPageBottom = 0;

  for (let i = 0; i < manifestArtboards.length; i += 1) {
    const ab = manifestArtboards[i];
    if (ab.file) coveredFiles.add(ab.file);
    resolved.push({
      artboard: ab,
      children: buildArtboardChildren(ab),
      isAssetGrid: false,
    });
    const bottom = ab.y + ab.height;
    if (bottom > maxPageBottom) maxPageBottom = bottom;
  }

  const extraPages = [];
  const imageFolders = new Map();
  const scripts = [];
  const texts = [];
  const fonts = [];
  const media = [];
  const others = [];

  for (let i = 0; i < projectFiles.length; i += 1) {
    const file = projectFiles[i];
    if (!file.name || file.name === 'canvas.json' || coveredFiles.has(file.name)) continue;
    const kind = classifyCanvasAssetKind(file);
    if (kind === 'page') {
      extraPages.push(file);
    } else if (kind === 'image') {
      const slash = file.name.indexOf('/');
      const folder = slash > 0 ? file.name.slice(0, slash) : '';
      let list = imageFolders.get(folder);
      if (!list) {
        list = [];
        imageFolders.set(folder, list);
      }
      list.push(file);
    } else if (kind === 'script') {
      scripts.push(file);
    } else if (kind === 'text') {
      texts.push(file);
    } else if (kind === 'font') {
      fonts.push(file);
    } else if (kind === 'media') {
      media.push(file);
    } else {
      others.push(file);
    }
  }

  if (extraPages.length > 0) {
    let cursorX = 0;
    for (let i = 0; i < resolved.length; i += 1) {
      const right = resolved[i].artboard.x + resolved[i].artboard.width;
      if (right > cursorX) cursorX = right;
    }
    if (cursorX > 0) cursorX += 64;
    for (let i = 0; i < extraPages.length; i += 1) {
      const f = extraPages[i];
      const ab = {
        id: 'auto-page-' + i + '-' + f.name,
        title: fileBasename(f.name),
        file: f.name,
        x: cursorX,
        y: 0,
        width: 1440,
        height: 900,
      };
      resolved.push({
        artboard: ab,
        children: buildArtboardChildren(ab),
        isAssetGrid: false,
      });
      cursorX += ab.width + 64;
      if (ab.y + ab.height > maxPageBottom) maxPageBottom = ab.y + ab.height;
    }
  }

  const buckets = [];
  const sortedImageFolders = Array.from(imageFolders.entries()).sort((a, b) => fastStringCompare(a[0], b[0]));
  for (let i = 0; i < sortedImageFolders.length; i += 1) {
    const folder = sortedImageFolders[i][0];
    const sorted = sortedImageFolders[i][1].slice().sort((a, b) => fastStringCompare(a.name, b.name));
    const slug = folder ? folder.replace(/[^a-zA-Z0-9_-]+/g, '-') : 'root';
    buckets.push({
      id: 'asset-grid-images-' + slug,
      title: folder || (labels && labels.images) || 'Images',
      sectionKind: 'image',
      files: sorted,
      tileWidth: 240,
      tileHeight: 184,
      columns: sorted.length <= 2 ? sorted.length : sorted.length <= 6 ? 3 : 4,
      gap: 20,
      padding: 24,
    });
  }

  function addFileBucket(id, title, sectionKind, list) {
    if (list.length === 0) return;
    const sorted = list.slice().sort((a, b) => fastStringCompare(a.name, b.name));
    buckets.push({
      id,
      title,
      sectionKind,
      files: sorted,
      tileWidth: 236,
      tileHeight: 108,
      columns: sorted.length <= 2 ? sorted.length : sorted.length <= 6 ? 3 : 4,
      gap: 16,
      padding: 24,
    });
  }

  addFileBucket('asset-grid-scripts', (labels && labels.scripts) || 'Scripts', 'script', scripts);
  addFileBucket('asset-grid-texts', (labels && labels.texts) || 'Documents', 'text', texts);
  addFileBucket('asset-grid-fonts', (labels && labels.fonts) || 'Fonts', 'font', fonts);
  addFileBucket('asset-grid-media', (labels && labels.media) || 'Media', 'media', media);
  addFileBucket('asset-grid-files', (labels && labels.files) || 'Files', 'file', others);

  const sectionGapX = 72;
  const sectionGapY = 96;
  const maxRowWidth = 2800;
  let rowX = 0;
  let rowY = resolved.length > 0 ? maxPageBottom + 104 : 0;
  let rowHeight = 0;

  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i];
    const dims = measureUniformGridDimensions(bucket);
    if (rowX > 0 && rowX + dims.width > maxRowWidth) {
      rowX = 0;
      rowY += rowHeight + sectionGapY;
      rowHeight = 0;
    }
    resolved.push(buildUniformGridArtboard(bucket, rowX, rowY, dims));
    rowX += dims.width + sectionGapX;
    if (dims.height > rowHeight) rowHeight = dims.height;
  }

  return resolved;
}

self.onmessage = function (ev) {
  const { id, manifestArtboards, projectFiles, labels } = ev.data;
  try {
    const layout = buildLayout(manifestArtboards, projectFiles, labels);
    self.postMessage({ id, layout });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
`;

let sharedWorker: Worker | null = null;
let sharedWorkerFailed = false;
let nextRequestId = 1;
const pendingRequests = new Map<
  number,
  {
    resolve: (layout: CanvasResolvedArtboard[]) => void;
    reject: (err: unknown) => void;
  }
>();

function getOrCreateLayoutWorker(): Worker | null {
  if (sharedWorkerFailed) return null;
  if (sharedWorker) return sharedWorker;
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  try {
    const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = (ev: MessageEvent<{ id: number; layout?: CanvasResolvedArtboard[]; error?: string }>) => {
      const entry = pendingRequests.get(ev.data.id);
      if (!entry) return;
      pendingRequests.delete(ev.data.id);
      if (ev.data.layout) {
        entry.resolve(ev.data.layout);
      } else {
        entry.reject(new Error(ev.data.error || 'Canvas layout worker failed'));
      }
    };
    worker.onerror = (err) => {
      sharedWorkerFailed = true;
      sharedWorker = null;
      for (const [, pending] of pendingRequests) {
        pending.reject(err);
      }
      pendingRequests.clear();
    };
    sharedWorker = worker;
    return worker;
  } catch {
    sharedWorkerFailed = true;
    return null;
  }
}

/**
 * Compute project canvas grid layout using the fastest strategy for the file count:
 * - `< CANVAS_LAYOUT_WORKER_THRESHOLD`: runs synchronously in a single pass (<0.2ms).
 * - `>= CANVAS_LAYOUT_WORKER_THRESHOLD`: offloads to a dedicated Web Worker with
 *   automatic main-thread fallback if Workers are unavailable.
 */
export async function computeProjectCanvasGridLayoutAsync(
  manifestArtboards: readonly CanvasArtboard[],
  projectFiles: readonly ProjectFile[],
  labels?: CanvasGridLayoutLabels,
  options?: { forceWorker?: boolean },
): Promise<CanvasResolvedArtboard[]> {
  const shouldUseWorker =
    options?.forceWorker || projectFiles.length >= CANVAS_LAYOUT_WORKER_THRESHOLD;

  if (!shouldUseWorker) {
    return buildProjectCanvasGridLayout(manifestArtboards, projectFiles, labels);
  }

  const worker = getOrCreateLayoutWorker();
  if (!worker) {
    return buildProjectCanvasGridLayout(manifestArtboards, projectFiles, labels);
  }

  const id = nextRequestId++;
  try {
    return await new Promise<CanvasResolvedArtboard[]>((resolve, reject) => {
      pendingRequests.set(id, { resolve, reject });
      worker.postMessage({
        id,
        manifestArtboards,
        projectFiles,
        labels,
      });
    });
  } catch {
    return buildProjectCanvasGridLayout(manifestArtboards, projectFiles, labels);
  }
}
