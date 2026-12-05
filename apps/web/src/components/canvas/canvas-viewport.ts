import type { CanvasArtboard, ProjectFile } from '@open-design/contracts';
import {
  CANVAS_TAB_ID,
  isCanvasTabId,
  isLiveArtifactTabId,
  isSideChatTabId,
  isTerminalTabId,
} from '../../types';

const WORKSPACE_DESIGN_FILES_TAB = '__design_files__';
const WORKSPACE_DESIGN_SYSTEM_TAB = '__design_system__';
const WORKSPACE_BROWSER_TAB_PREFIX = '__browser__:';

function isSpecialWorkspaceTabId(tabId: string): boolean {
  return (
    tabId === WORKSPACE_DESIGN_FILES_TAB
    || tabId === WORKSPACE_DESIGN_SYSTEM_TAB
    || tabId.startsWith(WORKSPACE_BROWSER_TAB_PREFIX)
    || isCanvasTabId(tabId)
    || isTerminalTabId(tabId)
    || isSideChatTabId(tabId)
    || isLiveArtifactTabId(tabId)
  );
}

export interface CanvasTransform {
  /** Screen-space X translation (px) applied before scaling. */
  x: number;
  /** Screen-space Y translation (px) applied before scaling. */
  y: number;
  /** Uniform zoom scale (1.0 = 100%). */
  scale: number;
}

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export type SingleFocusScaleMode = 'fit' | 'fill' | 'percent';

export type CanvasArtboardChildKind =
  | 'page'
  | 'image'
  | 'script'
  | 'text'
  | 'font'
  | 'media'
  | 'file';

/**
 * A page, image, script, font, or other project asset rendered strictly as a
 * child inside an artboard container. Coordinates `(x, y, width, height)` are
 * always relative to the parent artboard's top-left `(0, 0)`, never world-level
 * sibling coordinates.
 */
export interface CanvasArtboardChild {
  id: string;
  parentArtboardId: string;
  kind: CanvasArtboardChildKind;
  file: string;
  label: string;
  /** Optional display metadata for non-page asset tiles. */
  ext?: string;
  size?: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasAssetGridMeta {
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  gap: number;
  padding: number;
}

export interface CanvasWorldRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CanvasResolvedArtboard {
  artboard: CanvasArtboard;
  children: CanvasArtboardChild[];
  /** True for auto-generated asset-section grid artboards (images/scripts/fonts/etc.). */
  isAssetGrid: boolean;
  /** Section category for asset grids. */
  sectionKind?: CanvasArtboardChildKind;
  /** Uniform grid geometry enabling O(1) tile-level spatial virtualization. */
  gridMeta?: CanvasAssetGridMeta;
}

export interface LocalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const IMAGE_FILE_RE = /\.(png|jpe?g|webp|gif|svg|avif)$/i;
const FONT_FILE_RE = /\.(woff2?|ttf|otf|eot)$/i;
const SCRIPT_FILE_RE = /\.(m?js|cjs|tsx?|jsx|py|sh|zsh|bash|css|scss|less|json|ya?ml|toml|sql|go|rs)$/i;
const TEXT_FILE_RE = /\.(md|mdx|txt|rtf|csv|tsv|pdf|docx?|pptx?|xlsx?)$/i;
const MEDIA_FILE_RE = /\.(mp4|mov|webm|m4v|mp3|wav|ogg|m4a|flac)$/i;

export function isImageFilePath(filePath: string): boolean {
  return IMAGE_FILE_RE.test(filePath);
}

export function fileBasename(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

export function fileExtensionBadge(filePath: string): string {
  const base = fileBasename(filePath);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return 'FILE';
  return base.slice(dot + 1).toUpperCase().slice(0, 6);
}

export function classifyCanvasAssetKind(
  file: Pick<ProjectFile, 'name' | 'kind'> & { mime?: string },
): CanvasArtboardChildKind {
  if (file.kind === 'html') return 'page';
  if (file.kind === 'image' || IMAGE_FILE_RE.test(file.name)) return 'image';
  if (FONT_FILE_RE.test(file.name) || file.mime?.startsWith('font/')) return 'font';
  if (file.kind === 'code' || SCRIPT_FILE_RE.test(file.name)) return 'script';
  if (
    file.kind === 'text'
    || file.kind === 'document'
    || file.kind === 'pdf'
    || file.kind === 'presentation'
    || file.kind === 'spreadsheet'
    || TEXT_FILE_RE.test(file.name)
  ) {
    return 'text';
  }
  if (file.kind === 'video' || file.kind === 'audio' || MEDIA_FILE_RE.test(file.name)) {
    return 'media';
  }
  return 'file';
}

export interface CanvasTabRoutingDecision {
  /**
   * `'canvas-focus'` keeps the FileWorkspace tab strip clean (no new tab) and
   * focuses the resource inside the Canvas; `'open-tab'` falls back to regular
   * FileWorkspace tab activation.
   */
  action: 'canvas-focus' | 'open-tab';
  focusFile?: string;
}

/**
 * Determine whether opening a workspace target while Canvas Mode is active
 * should stay inside the Canvas (without creating a standalone tab) or switch
 * to a special workspace tab (Design Files, Browser, Terminal, Side Chat, etc.).
 */
export function resolveWorkspaceOpenInCanvasMode(
  isCanvasActive: boolean,
  targetName: string,
  options?: { allowTabInCanvas?: boolean },
): CanvasTabRoutingDecision {
  if (!isCanvasActive || options?.allowTabInCanvas || !targetName) {
    return { action: 'open-tab' };
  }
  if (isSpecialWorkspaceTabId(targetName)) {
    return { action: 'open-tab' };
  }
  return { action: 'canvas-focus', focusFile: targetName };
}

/**
 * When entering Canvas Mode on a project that already accumulated dozens of
 * standalone file tabs (images, scripts, pages, etc.), prune those resource
 * tabs while preserving special workspace surfaces and ensuring the Canvas tab
 * itself is present.
 */
export function pruneResourceTabsForCanvas(tabs: readonly string[]): string[] {
  const kept = tabs.filter((name) => isSpecialWorkspaceTabId(name));
  if (!kept.includes(CANVAS_TAB_ID)) {
    kept.push(CANVAS_TAB_ID);
  }
  return kept;
}

/**
 * Convert world canvas coordinates to artboard-local coordinates relative to
 * `(artboard.x, artboard.y)`.
 */
export function canvasToArtboardLocal(
  canvasX: number,
  canvasY: number,
  artboard: Pick<CanvasArtboard, 'x' | 'y'>,
): { x: number; y: number } {
  return {
    x: canvasX - artboard.x,
    y: canvasY - artboard.y,
  };
}

/**
 * Convert artboard-local coordinates back to world canvas coordinates.
 */
export function artboardLocalToCanvas(
  localX: number,
  localY: number,
  artboard: Pick<CanvasArtboard, 'x' | 'y'>,
): { x: number; y: number } {
  return {
    x: artboard.x + localX,
    y: artboard.y + localY,
  };
}

/**
 * Clamp a child rect strictly within the parent artboard's `[0..width, 0..height]`
 * local coordinate space so child pages/images/overlays cannot escape their artboard.
 */
export function clampChildRectToArtboard(
  rect: LocalRect,
  artboard: Pick<CanvasArtboard, 'width' | 'height'>,
): LocalRect {
  const maxW = Math.max(1, artboard.width);
  const maxH = Math.max(1, artboard.height);
  const x = Math.max(0, Math.min(maxW, Math.round(rect.x)));
  const y = Math.max(0, Math.min(maxH, Math.round(rect.y)));
  const width = Math.max(0, Math.min(maxW - x, Math.round(rect.width)));
  const height = Math.max(0, Math.min(maxH - y, Math.round(rect.height)));
  return { x, y, width, height };
}

/**
 * Find the topmost artboard whose world bounds contain `(canvasX, canvasY)`.
 */
export function findArtboardContainingPoint<
  T extends Pick<CanvasArtboard, 'id' | 'x' | 'y' | 'width' | 'height'>,
>(artboards: readonly T[], canvasX: number, canvasY: number): T | null {
  for (let i = artboards.length - 1; i >= 0; i -= 1) {
    const ab = artboards[i];
    if (!ab) continue;
    if (
      canvasX >= ab.x
      && canvasX <= ab.x + ab.width
      && canvasY >= ab.y
      && canvasY <= ab.y + ab.height
    ) {
      return ab;
    }
  }
  return null;
}

/**
 * Build the child nodes (page and/or images) rendered INSIDE an artboard container.
 * Every returned child carries `parentArtboardId === artboard.id` and local
 * coordinates clamped inside `[0..artboard.width, 0..artboard.height]`.
 */
export function buildArtboardChildren(
  artboard: Pick<CanvasArtboard, 'id' | 'title' | 'file' | 'width' | 'height'>,
  attachedImages: ReadonlyArray<{ file: string; label?: string }> = [],
): CanvasArtboardChild[] {
  const isImagePrimary = isImageFilePath(artboard.file);
  const children: CanvasArtboardChild[] = [];

  if (attachedImages.length > 0 && !artboard.file) {
    // Pure image-container artboard: tile image children inside the artboard bounds.
    const padding = 24;
    const gap = 16;
    const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(attachedImages.length))));
    const rows = Math.max(1, Math.ceil(attachedImages.length / cols));
    const innerW = Math.max(64, artboard.width - padding * 2);
    const innerH = Math.max(64, artboard.height - padding * 2);
    const cellW = Math.max(32, Math.floor((innerW - gap * (cols - 1)) / cols));
    const cellH = Math.max(32, Math.floor((innerH - gap * (rows - 1)) / rows));

    attachedImages.forEach((img, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const rect = clampChildRectToArtboard(
        {
          x: padding + col * (cellW + gap),
          y: padding + row * (cellH + gap),
          width: cellW,
          height: cellH,
        },
        artboard,
      );
      children.push({
        id: `${artboard.id}:image:${index}`,
        parentArtboardId: artboard.id,
        kind: 'image',
        file: img.file,
        label: img.label || img.file,
        ...rect,
      });
    });
    return children;
  }

  // Primary page or image fills the artboard's local coordinate frame (0, 0, W, H).
  const primaryRect = clampChildRectToArtboard(
    { x: 0, y: 0, width: artboard.width, height: artboard.height },
    artboard,
  );
  children.push({
    id: `${artboard.id}:${isImagePrimary ? 'image' : 'page'}:primary`,
    parentArtboardId: artboard.id,
    kind: isImagePrimary ? 'image' : 'page',
    file: artboard.file,
    label: artboard.title,
    ...primaryRect,
  });

  // Any explicitly attached image children sit in a non-overlapping strip inside
  // the bottom edge of the artboard container, still strictly within its bounds.
  if (attachedImages.length > 0) {
    const pad = 16;
    const gap = 12;
    const thumbH = Math.min(120, Math.max(48, Math.round(artboard.height * 0.16)));
    const maxThumbs = Math.min(attachedImages.length, 6);
    const availW = Math.max(48, artboard.width - pad * 2);
    const thumbW = Math.max(48, Math.floor((availW - gap * (maxThumbs - 1)) / maxThumbs));
    const topY = Math.max(0, artboard.height - pad - thumbH);

    for (let i = 0; i < maxThumbs; i += 1) {
      const img = attachedImages[i];
      if (!img) continue;
      const rect = clampChildRectToArtboard(
        {
          x: pad + i * (thumbW + gap),
          y: topY,
          width: thumbW,
          height: thumbH,
        },
        artboard,
      );
      children.push({
        id: `${artboard.id}:image:${i}`,
        parentArtboardId: artboard.id,
        kind: 'image',
        file: img.file,
        label: img.label || img.file,
        ...rect,
      });
    }
  }

  return children;
}

interface AssetGridBucket {
  id: string;
  title: string;
  sectionKind: CanvasArtboardChildKind;
  files: ProjectFile[];
  tileWidth: number;
  tileHeight: number;
  columns: number;
  gap: number;
  padding: number;
}

function fastStringCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function measureUniformGridDimensions(bucket: AssetGridBucket): {
  cols: number;
  rows: number;
  width: number;
  height: number;
} {
  const cols = Math.max(1, Math.min(bucket.columns, bucket.files.length));
  const rows = Math.max(1, Math.ceil(bucket.files.length / cols));
  const width = bucket.padding * 2 + cols * bucket.tileWidth + (cols - 1) * bucket.gap;
  const height = bucket.padding * 2 + rows * bucket.tileHeight + (rows - 1) * bucket.gap;
  return { cols, rows, width, height };
}

function buildUniformGridArtboard(
  bucket: AssetGridBucket,
  x: number,
  y: number,
  dims?: { cols: number; rows: number; width: number; height: number },
): CanvasResolvedArtboard {
  const { cols, rows, width, height } = dims ?? measureUniformGridDimensions(bucket);

  const artboard: CanvasArtboard = {
    id: bucket.id,
    title: `${bucket.title} (${bucket.files.length})`,
    file: bucket.files[0]?.name ?? '',
    x,
    y,
    width,
    height,
  };

  const stepX = bucket.tileWidth + bucket.gap;
  const stepY = bucket.tileHeight + bucket.gap;
  const count = bucket.files.length;
  const children = new Array<CanvasArtboardChild>(count);

  for (let index = 0; index < count; index += 1) {
    const file = bucket.files[index]!;
    const col = index % cols;
    const row = (index / cols) | 0;
    children[index] = {
      id: `${bucket.id}:tile:${index}`,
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

/**
 * Build a flat, evenly spaced, non-overlapping Canvas layout that presents ALL
 * project resources (pages, images grouped by folder, scripts, texts, fonts,
 * media, other files) as neat child tiles inside typed artboard containers.
 */
export function buildProjectCanvasGridLayout(
  manifestArtboards: readonly CanvasArtboard[],
  projectFiles: readonly ProjectFile[],
  labels?: {
    images?: string;
    scripts?: string;
    texts?: string;
    fonts?: string;
    media?: string;
    files?: string;
  },
): CanvasResolvedArtboard[] {
  const resolved: CanvasResolvedArtboard[] = [];
  const coveredFiles = new Set<string>();

  // 1. Preserve all explicit HTML/manifest artboards on the top band.
  let maxPageBottom = 0;
  for (const ab of manifestArtboards) {
    if (ab.file) coveredFiles.add(ab.file);
    resolved.push({
      artboard: ab,
      children: buildArtboardChildren(ab),
      isAssetGrid: false,
    });
    const bottom = ab.y + ab.height;
    if (bottom > maxPageBottom) maxPageBottom = bottom;
  }

  // 2. Partition all remaining visible project files by resource category.
  const extraPages: ProjectFile[] = [];
  const imageFolders = new Map<string, ProjectFile[]>();
  const scripts: ProjectFile[] = [];
  const texts: ProjectFile[] = [];
  const fonts: ProjectFile[] = [];
  const media: ProjectFile[] = [];
  const others: ProjectFile[] = [];

  for (const file of projectFiles) {
    if (!file.name || file.name === 'canvas.json' || coveredFiles.has(file.name)) continue;
    const kind = classifyCanvasAssetKind(file);
    if (kind === 'page') {
      extraPages.push(file);
    } else if (kind === 'image') {
      const slash = file.name.indexOf('/');
      const folder = slash > 0 ? file.name.slice(0, slash) : '';
      const list = imageFolders.get(folder) ?? [];
      list.push(file);
      imageFolders.set(folder, list);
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

  // Place any unmanifested HTML pages next to existing page artboards.
  if (extraPages.length > 0) {
    let cursorX = resolved.reduce((max, item) => Math.max(max, item.artboard.x + item.artboard.width), 0);
    if (cursorX > 0) cursorX += 64;
    for (let i = 0; i < extraPages.length; i += 1) {
      const f = extraPages[i];
      if (!f) continue;
      const ab: CanvasArtboard = {
        id: `auto-page-${i}-${f.name}`,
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
      maxPageBottom = Math.max(maxPageBottom, ab.y + ab.height);
    }
  }

  // 3. Build uniform-grid artboard containers for every non-empty asset section.
  const buckets: AssetGridBucket[] = [];
  const sortedImageFolders = Array.from(imageFolders.entries()).sort(([a], [b]) =>
    fastStringCompare(a, b),
  );
  for (const [folder, folderFiles] of sortedImageFolders) {
    const sorted = folderFiles.slice().sort((a, b) => fastStringCompare(a.name, b.name));
    const slug = folder ? folder.replace(/[^a-zA-Z0-9_-]+/g, '-') : 'root';
    buckets.push({
      id: `asset-grid-images-${slug}`,
      title: folder || labels?.images || 'Images',
      sectionKind: 'image',
      files: sorted,
      tileWidth: 240,
      tileHeight: 184,
      columns: sorted.length <= 2 ? sorted.length : sorted.length <= 6 ? 3 : 4,
      gap: 20,
      padding: 24,
    });
  }

  const addFileBucket = (
    id: string,
    title: string,
    sectionKind: CanvasArtboardChildKind,
    list: ProjectFile[],
  ) => {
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
  };

  addFileBucket('asset-grid-scripts', labels?.scripts || 'Scripts', 'script', scripts);
  addFileBucket('asset-grid-texts', labels?.texts || 'Documents', 'text', texts);
  addFileBucket('asset-grid-fonts', labels?.fonts || 'Fonts', 'font', fonts);
  addFileBucket('asset-grid-media', labels?.media || 'Media', 'media', media);
  addFileBucket('asset-grid-files', labels?.files || 'Files', 'file', others);

  // 4. Arrange section artboards cleanly in wrapped rows below the pages band (single pass).
  const sectionGapX = 72;
  const sectionGapY = 96;
  const maxRowWidth = 2800;
  let rowX = 0;
  let rowY = resolved.length > 0 ? maxPageBottom + 104 : 0;
  let rowHeight = 0;

  for (const bucket of buckets) {
    const dims = measureUniformGridDimensions(bucket);
    if (rowX > 0 && rowX + dims.width > maxRowWidth) {
      rowX = 0;
      rowY += rowHeight + sectionGapY;
      rowHeight = 0;
    }
    const placed = buildUniformGridArtboard(bucket, rowX, rowY, dims);
    resolved.push(placed);
    rowX += dims.width + sectionGapX;
    if (dims.height > rowHeight) rowHeight = dims.height;
  }

  return resolved;
}

export const CANVAS_MIN_ZOOM = 0.08;
export const CANVAS_MAX_ZOOM = 3;
export const CANVAS_ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, scale));
}

export function screenToCanvas(
  screenX: number,
  screenY: number,
  transform: CanvasTransform,
): { x: number; y: number } {
  return {
    x: (screenX - transform.x) / transform.scale,
    y: (screenY - transform.y) / transform.scale,
  };
}

export function canvasToScreen(
  canvasX: number,
  canvasY: number,
  transform: CanvasTransform,
): { x: number; y: number } {
  return {
    x: canvasX * transform.scale + transform.x,
    y: canvasY * transform.scale + transform.y,
  };
}

/**
 * Zoom around a specific screen-space pivot point (e.g. mouse cursor or
 * viewport center) so the canvas point under the cursor stays stationary.
 */
export function zoomAroundPoint(
  transform: CanvasTransform,
  nextScaleRaw: number,
  pivotScreenX: number,
  pivotScreenY: number,
): CanvasTransform {
  const nextScale = clampZoom(nextScaleRaw);
  const ratio = nextScale / transform.scale;
  return {
    scale: nextScale,
    x: pivotScreenX - (pivotScreenX - transform.x) * ratio,
    y: pivotScreenY - (pivotScreenY - transform.y) * ratio,
  };
}

export function computeArtboardsBounds(
  artboards: ReadonlyArray<Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>>,
): CanvasBounds | null {
  if (artboards.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ab of artboards) {
    if (ab.x < minX) minX = ab.x;
    if (ab.y < minY) minY = ab.y;
    if (ab.x + ab.width > maxX) maxX = ab.x + ab.width;
    if (ab.y + ab.height > maxY) maxY = ab.y + ab.height;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Compute a transform that fits `bounds` neatly inside `(viewportW, viewportH)`
 * with breathing room for the artboard headers and bottom floating capsule.
 */
export function computeFitTransform(
  bounds: CanvasBounds | null,
  viewportW: number,
  viewportH: number,
  padding = { top: 68, right: 56, bottom: 96, left: 56 },
): CanvasTransform {
  if (!bounds || viewportW <= 0 || viewportH <= 0) {
    return { x: 48, y: 64, scale: 0.5 };
  }
  const availW = Math.max(120, viewportW - padding.left - padding.right);
  const availH = Math.max(120, viewportH - padding.top - padding.bottom);
  const rawScale = Math.min(availW / bounds.width, availH / bounds.height, 1);
  const scale = clampZoom(rawScale);
  const contentW = bounds.width * scale;
  const contentH = bounds.height * scale;
  const x = padding.left + (availW - contentW) / 2 - bounds.minX * scale;
  const y = padding.top + (availH - contentH) / 2 - bounds.minY * scale;
  return { x, y, scale };
}

/**
 * Viewport culling check with overscan margin (in screen px) so artboards
 * outside the active viewport stay lightweight skeletons and never freeze the
 * browser with excess live iframes.
 */
export function isArtboardInViewport(
  artboard: Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>,
  transform: CanvasTransform,
  viewportW: number,
  viewportH: number,
  overscanPx = 280,
): boolean {
  if (viewportW <= 0 || viewportH <= 0) return true;
  const left = artboard.x * transform.scale + transform.x;
  const top = artboard.y * transform.scale + transform.y;
  const right = left + artboard.width * transform.scale;
  const bottom = top + artboard.height * transform.scale;
  return (
    right >= -overscanPx
    && left <= viewportW + overscanPx
    && bottom >= -overscanPx
    && top <= viewportH + overscanPx
  );
}

/**
 * Compute the visible world-space bounding box corresponding to the viewport
 * expanded by `overscanPx` screen pixels on every side.
 */
export function getViewportWorldRect(
  transform: CanvasTransform,
  viewportW: number,
  viewportH: number,
  overscanPx = 320,
): CanvasWorldRect | null {
  if (viewportW <= 0 || viewportH <= 0 || transform.scale <= 0) return null;
  const invScale = 1 / transform.scale;
  return {
    minX: (-overscanPx - transform.x) * invScale,
    minY: (-overscanPx - transform.y) * invScale,
    maxX: (viewportW + overscanPx - transform.x) * invScale,
    maxY: (viewportH + overscanPx - transform.y) * invScale,
  };
}

export function isArtboardInWorldRect(
  artboard: Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>,
  rect: CanvasWorldRect | null,
): boolean {
  if (!rect) return true;
  return (
    artboard.x + artboard.width >= rect.minX
    && artboard.x <= rect.maxX
    && artboard.y + artboard.height >= rect.minY
    && artboard.y <= rect.maxY
  );
}

/**
 * Tile-level spatial virtualization inside an artboard container.
 * Uses O(1) grid-index math for uniform asset-grid artboards so even tens of
 * thousands of tiles slice in microseconds, and falls back to fast AABB tests
 * for custom artboards.
 */
export function getVisibleChildrenInArtboard(
  artboard: Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>,
  children: readonly CanvasArtboardChild[],
  viewportWorldRect: CanvasWorldRect | null,
  gridMeta?: CanvasAssetGridMeta,
): readonly CanvasArtboardChild[] {
  if (children.length === 0) return children;
  if (!viewportWorldRect) return children;
  if (!isArtboardInWorldRect(artboard, viewportWorldRect)) return [];

  // Fast path: entire artboard is inside the viewport rect — return original
  // reference directly so memoized child lists stay referentially stable.
  if (
    artboard.x >= viewportWorldRect.minX
    && artboard.y >= viewportWorldRect.minY
    && artboard.x + artboard.width <= viewportWorldRect.maxX
    && artboard.y + artboard.height <= viewportWorldRect.maxY
  ) {
    return children;
  }

  const localMinX = viewportWorldRect.minX - artboard.x;
  const localMinY = viewportWorldRect.minY - artboard.y;
  const localMaxX = viewportWorldRect.maxX - artboard.x;
  const localMaxY = viewportWorldRect.maxY - artboard.y;

  if (gridMeta && gridMeta.cols > 0 && gridMeta.rows > 0) {
    const stepX = gridMeta.tileWidth + gridMeta.gap;
    const stepY = gridMeta.tileHeight + gridMeta.gap;
    const colStart = Math.max(
      0,
      Math.floor((localMinX - gridMeta.padding - gridMeta.tileWidth) / stepX) + 1,
    );
    const colEnd = Math.min(
      gridMeta.cols - 1,
      Math.floor((localMaxX - gridMeta.padding) / stepX),
    );
    const rowStart = Math.max(
      0,
      Math.floor((localMinY - gridMeta.padding - gridMeta.tileHeight) / stepY) + 1,
    );
    const rowEnd = Math.min(
      gridMeta.rows - 1,
      Math.floor((localMaxY - gridMeta.padding) / stepY),
    );
    if (colStart > colEnd || rowStart > rowEnd) return [];
    if (
      colStart === 0
      && colEnd === gridMeta.cols - 1
      && rowStart === 0
      && rowEnd === gridMeta.rows - 1
    ) {
      return children;
    }
    const visible: CanvasArtboardChild[] = [];
    for (let r = rowStart; r <= rowEnd; r += 1) {
      const rowBase = r * gridMeta.cols;
      for (let c = colStart; c <= colEnd; c += 1) {
        const idx = rowBase + c;
        if (idx < children.length) {
          visible.push(children[idx]!);
        }
      }
    }
    return visible;
  }

  const visible: CanvasArtboardChild[] = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (
      child.x + child.width >= localMinX
      && child.x <= localMaxX
      && child.y + child.height >= localMinY
      && child.y <= localMaxY
    ) {
      visible.push(child);
    }
  }
  return visible;
}

/**
 * Determine whether the live imperative GPU camera has drifted far enough from
 * the last React-committed virtualization window to warrant streaming in newly
 * revealed artboards/tiles mid-gesture.
 */
export function shouldSyncViewportWindow(
  committed: CanvasTransform,
  live: CanvasTransform,
  viewportW: number,
  viewportH: number,
  panThresholdPx = 160,
  scaleRatioThreshold = 0.14,
): boolean {
  const dx = Math.abs(live.x - committed.x);
  const dy = Math.abs(live.y - committed.y);
  if (dx >= panThresholdPx || dy >= panThresholdPx) return true;
  if (committed.scale <= 0) return true;
  const scaleDelta = Math.abs(live.scale - committed.scale) / committed.scale;
  if (scaleDelta >= scaleRatioThreshold) {
    // Also check if viewport corners shifted meaningfully
    const cornerDrift = Math.max(viewportW, viewportH) * scaleDelta;
    if (cornerDrift >= panThresholdPx) return true;
  }
  return false;
}

/**
 * Single-artboard focus mode zoom computation (`填满 | 适应 | 100%`).
 */
/** Default zoom when opening an artboard in single (detail) view — fill the stage. */
export function defaultSingleArtboardDetailZoomMode(): SingleFocusScaleMode {
  return 'fill';
}

/** In-flow detail chrome row (`Edit` + `填满|适应|100%`), not the FileViewer toolbar. */
export const CANVAS_DETAIL_CHROME_ROW_PX = 44;

/** FileViewer toolbar stacked above the artboard-sized preview in fit mode. */
export const CANVAS_DETAIL_VIEWER_TOOLBAR_PX = 52;

export function computeSingleArtboardDetailScale(
  mode: SingleFocusScaleMode,
  stageWidth: number,
  stageHeight: number,
  artboardWidth: number,
  artboardHeight: number,
  explicitPercent = 100,
): number {
  const availHeight = Math.max(160, stageHeight - CANVAS_DETAIL_CHROME_ROW_PX);
  if (mode === 'fit') {
    return computeSingleFocusScale(
      'fit',
      stageWidth,
      availHeight,
      artboardWidth,
      artboardHeight + CANVAS_DETAIL_VIEWER_TOOLBAR_PX,
      explicitPercent,
    );
  }
  return computeSingleFocusScale(
    mode,
    stageWidth,
    availHeight,
    artboardWidth,
    artboardHeight,
    explicitPercent,
  );
}

export function computeSingleArtboardDetailFitLayoutMargin(
  scale: number,
  artboardHeight: number,
): number {
  if (scale >= 1) return 0;
  return (artboardHeight + CANVAS_DETAIL_VIEWER_TOOLBAR_PX) * (scale - 1);
}

export function computeSingleFocusScale(
  mode: SingleFocusScaleMode,
  containerW: number,
  containerH: number,
  artboardW: number,
  artboardH: number,
  explicitPercent = 100,
): number {
  if (containerW <= 0 || containerH <= 0 || artboardW <= 0 || artboardH <= 0) {
    return 1;
  }
  if (mode === 'percent') {
    return clampZoom(explicitPercent / 100);
  }
  const padX = 48;
  const padY = 96;
  const availW = Math.max(160, containerW - padX);
  const availH = Math.max(160, containerH - padY);
  if (mode === 'fill') {
    return clampZoom(availW / artboardW);
  }
  return clampZoom(Math.min(availW / artboardW, availH / artboardH, 1));
}
