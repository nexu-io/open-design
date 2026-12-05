import { z } from 'zod';

export const CANVAS_MANIFEST_FILENAME = 'canvas.json';
export const CANVAS_SCHEMA_VERSION = 1 as const;
export const DEFAULT_CANVAS_PAGE_ID = 'page-1';
export const DEFAULT_CANVAS_PAGE_NAME = 'Page 1';
export const DEFAULT_ARTBOARD_GAP = 64;
export const DEFAULT_ARTBOARD_WIDTH = 1440;
export const DEFAULT_ARTBOARD_HEIGHT = 900;

export interface CanvasArtboardPreset {
  id: string;
  label: string;
  category: 'social' | 'web' | 'mobile' | 'presentation';
  width: number;
  height: number;
}

export const CANVAS_ARTBOARD_PRESETS: readonly CanvasArtboardPreset[] = [
  { id: 'wechat-cover', label: 'WeChat Cover', category: 'social', width: 900, height: 383 },
  { id: 'wechat-sub', label: 'WeChat Secondary', category: 'social', width: 500, height: 500 },
  { id: 'x-card', label: 'X / Social Card', category: 'social', width: 1600, height: 900 },
  { id: 'x-header', label: 'X Header', category: 'social', width: 1500, height: 500 },
  { id: 'square-1080', label: 'Square Post', category: 'social', width: 1080, height: 1080 },
  { id: 'poster-portrait', label: 'Poster 3:4', category: 'social', width: 1080, height: 1440 },
  { id: 'desktop-web', label: 'Desktop Web', category: 'web', width: 1440, height: 900 },
  { id: 'mobile-app', label: 'Mobile Screen', category: 'mobile', width: 390, height: 844 },
  { id: 'slide-16x9', label: 'Slide 16:9', category: 'presentation', width: 1280, height: 720 },
] as const;

export const CanvasArtboardSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  file: z.string().min(1),
  width: z.number().finite().positive().max(16000),
  height: z.number().finite().positive().max(16000),
  x: z.number().finite(),
  y: z.number().finite(),
  preset: z.string().optional(),
  notes: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type CanvasArtboard = z.infer<typeof CanvasArtboardSchema>;

export const CanvasPageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  artboards: z.array(CanvasArtboardSchema),
});

export type CanvasPage = z.infer<typeof CanvasPageSchema>;

export const CanvasManifestSchema = z.object({
  version: z.literal(1),
  title: z.string().optional(),
  updatedAt: z.string(),
  revision: z.number().int().nonnegative(),
  pages: z.array(CanvasPageSchema).min(1),
});

export type CanvasManifest = z.infer<typeof CanvasManifestSchema>;

export interface ProjectCanvasResponse {
  manifest: CanvasManifest;
  source: 'manifest' | 'auto';
  persisted: boolean;
}

export interface SaveProjectCanvasRequest {
  manifest: CanvasManifest;
  baseRevision?: number;
  mergeStrategy?: 'replace' | 'merge-layout';
}

export interface CanvasMutationResponse {
  manifest: CanvasManifest;
  mergedFromConflict?: boolean;
}

export interface PatchCanvasArtboardRequest {
  pageId?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  title?: string;
  file?: string;
  preset?: string;
  notes?: string;
}

export interface CreateCanvasArtboardRequest {
  pageId?: string;
  id?: string;
  title: string;
  file?: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
  preset?: string;
  html?: string;
}

export interface CreateCanvasArtboardResponse {
  manifest: CanvasManifest;
  artboard: CanvasArtboard;
  createdFile?: string;
}

export interface CanvasCandidateFile {
  readonly name: string;
  readonly path?: string;
  readonly kind?: string;
  readonly type?: string;
}

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function isPreviewableCanvasHtmlFile(file: CanvasCandidateFile): boolean {
  if (file.type === 'dir') return false;
  const rel = normalizeRelPath(file.path ?? file.name);
  if (!rel || rel.startsWith('.') || rel.includes('/.')) return false;
  if (!/\.html?$/i.test(rel)) return false;
  return true;
}

export function hasCanvasManifestFile(files: ReadonlyArray<CanvasCandidateFile>): boolean {
  return files.some((file) => {
    if (file.type === 'dir') return false;
    const rel = normalizeRelPath(file.path ?? file.name).toLowerCase();
    return rel === CANVAS_MANIFEST_FILENAME;
  });
}

/**
 * Automatic Canvas entry predicate (auto_multi_or_manifest):
 * Enter Canvas mode automatically when the project either ships `canvas.json`
 * or contains at least two previewable HTML deliverables.
 */
export function shouldAutoOpenCanvas(files: ReadonlyArray<CanvasCandidateFile>): boolean {
  if (hasCanvasManifestFile(files)) return true;
  let htmlCount = 0;
  for (const file of files) {
    if (isPreviewableCanvasHtmlFile(file)) {
      htmlCount += 1;
      if (htmlCount >= 2) return true;
    }
  }
  return false;
}

export function inferArtboardSizeFromFileName(fileName: string): {
  width: number;
  height: number;
  preset?: string;
} {
  const base = normalizeRelPath(fileName).split('/').pop() ?? fileName;
  const explicit = base.match(/(\d{3,4})\s*[xX×]\s*(\d{3,4})/);
  if (explicit) {
    const w = Number(explicit[1]);
    const h = Number(explicit[2]);
    if (w >= 200 && w <= 8000 && h >= 200 && h <= 8000) {
      return { width: w, height: h };
    }
  }
  const lower = base.toLowerCase();
  if (/mobile|phone|ios|android|app/.test(lower)) {
    return { width: 390, height: 844, preset: 'mobile-app' };
  }
  if (/wechat[-_]?cover|gongzhonghao|toutu|头图/.test(lower)) {
    return { width: 900, height: 383, preset: 'wechat-cover' };
  }
  if (/wechat[-_]?sub|citu|次图/.test(lower)) {
    return { width: 500, height: 500, preset: 'wechat-sub' };
  }
  if (/x[-_]?header|twitter[-_]?header|banner/.test(lower)) {
    return { width: 1500, height: 500, preset: 'x-header' };
  }
  if (/x[-_]?card|twitter[-_]?card|og[-_]?image|share[-_]?card/.test(lower)) {
    return { width: 1600, height: 900, preset: 'x-card' };
  }
  if (/square|fangtu|方图|instagram|ig[-_]?post/.test(lower)) {
    return { width: 1080, height: 1080, preset: 'square-1080' };
  }
  if (/poster|xiaohongshu|xhs|portrait/.test(lower)) {
    return { width: 1080, height: 1440, preset: 'poster-portrait' };
  }
  if (/deck|slide|ppt|presentation/.test(lower)) {
    return { width: 1280, height: 720, preset: 'slide-16x9' };
  }
  return { width: DEFAULT_ARTBOARD_WIDTH, height: DEFAULT_ARTBOARD_HEIGHT, preset: 'desktop-web' };
}

export function artboardTitleFromFileName(fileName: string): string {
  const base = normalizeRelPath(fileName).split('/').pop() ?? fileName;
  const stem = base.replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').trim();
  if (!stem) return 'Untitled';
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

export function slugifyArtboardId(input: string, existingIds: ReadonlySet<string>): string {
  const base = input
    .toLowerCase()
    .replace(/\.html?$/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'artboard';
  if (!existingIds.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

export function computeNextArtboardPosition(
  existing: ReadonlyArray<Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>>,
  width: number,
  height: number,
  gap = DEFAULT_ARTBOARD_GAP,
): { x: number; y: number } {
  if (existing.length === 0) return { x: 0, y: 0 };
  // Place side-by-side to the right of the rightmost artboard on the top band,
  // or wrap cleanly when a row already spans past 3800px from the leftmost edge.
  let minX = Infinity;
  let maxRight = -Infinity;
  let anchorY = existing[0]!.y;
  let maxBottom = -Infinity;
  for (const ab of existing) {
    if (ab.x < minX) minX = ab.x;
    if (ab.x + ab.width > maxRight) maxRight = ab.x + ab.width;
    if (ab.y + ab.height > maxBottom) maxBottom = ab.y + ab.height;
    if (ab.y < anchorY) anchorY = ab.y;
  }
  if (maxRight - minX + gap + width <= 4200) {
    return { x: Math.round(maxRight + gap), y: Math.round(anchorY) };
  }
  return { x: Math.round(minX), y: Math.round(maxBottom + gap * 1.5) };
}

/**
 * Derive a deterministic canvas layout from standalone project HTML files when
 * `canvas.json` does not exist yet. Keeps index.html / main page first on the
 * left and arranges additional deliverables neatly to its right.
 */
export function deriveAutoCanvasManifest(
  files: ReadonlyArray<CanvasCandidateFile>,
  projectTitle?: string,
  nowIso = new Date().toISOString(),
): CanvasManifest {
  const htmlFiles = files
    .filter(isPreviewableCanvasHtmlFile)
    .map((f) => normalizeRelPath(f.path ?? f.name))
    .sort((a, b) => {
      const aIndex = /(^|\/)index\.html?$/i.test(a) ? 0 : 1;
      const bIndex = /(^|\/)index\.html?$/i.test(b) ? 0 : 1;
      if (aIndex !== bIndex) return aIndex - bIndex;
      return a.localeCompare(b);
    });

  const ids = new Set<string>();
  const artboards: CanvasArtboard[] = [];
  for (const file of htmlFiles) {
    const id = slugifyArtboardId(file, ids);
    ids.add(id);
    const { width, height, preset } = inferArtboardSizeFromFileName(file);
    const pos = computeNextArtboardPosition(artboards, width, height);
    artboards.push({
      id,
      title: artboardTitleFromFileName(file),
      file,
      width,
      height,
      x: pos.x,
      y: pos.y,
      ...(preset ? { preset } : {}),
    });
  }

  return {
    version: CANVAS_SCHEMA_VERSION,
    ...(projectTitle?.trim() ? { title: projectTitle.trim() } : {}),
    updatedAt: nowIso,
    revision: 0,
    pages: [
      {
        id: DEFAULT_CANVAS_PAGE_ID,
        name: DEFAULT_CANVAS_PAGE_NAME,
        artboards,
      },
    ],
  };
}

/**
 * Tolerantly parse and normalize a `canvas.json` payload (written either by
 * OpenDesign or directly by an AI agent). Accepts shorthand / partial fields
 * and produces a valid `CanvasManifest`.
 */
export function normalizeCanvasManifest(
  raw: unknown,
  fallbackTitle?: string,
  nowIso = new Date().toISOString(),
): CanvasManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const rawPages: unknown[] = Array.isArray(obj.pages)
    ? obj.pages
    : Array.isArray(obj.artboards)
      ? [{ id: DEFAULT_CANVAS_PAGE_ID, name: DEFAULT_CANVAS_PAGE_NAME, artboards: obj.artboards }]
      : [];

  const pages: CanvasPage[] = [];
  const usedPageIds = new Set<string>();

  for (let pIndex = 0; pIndex < rawPages.length; pIndex += 1) {
    const entry = rawPages[pIndex];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const pObj = entry as Record<string, unknown>;
    const rawPageName = typeof pObj.name === 'string' && pObj.name.trim()
      ? pObj.name.trim()
      : `Page ${pIndex + 1}`;
    const rawPageId = typeof pObj.id === 'string' && pObj.id.trim()
      ? pObj.id.trim()
      : `page-${pIndex + 1}`;
    const pageId = usedPageIds.has(rawPageId) ? `${rawPageId}-${pIndex + 1}` : rawPageId;
    usedPageIds.add(pageId);

    const rawArtboards = Array.isArray(pObj.artboards) ? pObj.artboards : [];
    const usedIds = new Set<string>();
    const artboards: CanvasArtboard[] = [];

    for (const item of rawArtboards) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const aObj = item as Record<string, unknown>;
      const rawFile = typeof aObj.file === 'string'
        ? aObj.file
        : typeof aObj.path === 'string'
          ? aObj.path
          : typeof aObj.src === 'string'
            ? aObj.src
            : '';
      const file = normalizeRelPath(rawFile);
      if (!file) continue;

      const inferred = inferArtboardSizeFromFileName(file);
      const width = typeof aObj.width === 'number' && Number.isFinite(aObj.width) && aObj.width > 0
        ? Math.min(16000, Math.round(aObj.width))
        : inferred.width;
      const height = typeof aObj.height === 'number' && Number.isFinite(aObj.height) && aObj.height > 0
        ? Math.min(16000, Math.round(aObj.height))
        : inferred.height;
      const fallbackPos = computeNextArtboardPosition(artboards, width, height);
      const x = typeof aObj.x === 'number' && Number.isFinite(aObj.x)
        ? Math.round(aObj.x)
        : fallbackPos.x;
      const y = typeof aObj.y === 'number' && Number.isFinite(aObj.y)
        ? Math.round(aObj.y)
        : fallbackPos.y;

      const rawId = typeof aObj.id === 'string' && aObj.id.trim() ? aObj.id.trim() : file;
      const id = usedIds.has(rawId) ? slugifyArtboardId(rawId, usedIds) : rawId;
      usedIds.add(id);

      const title = typeof aObj.title === 'string' && aObj.title.trim()
        ? aObj.title.trim()
        : typeof aObj.name === 'string' && aObj.name.trim()
          ? aObj.name.trim()
          : artboardTitleFromFileName(file);

      artboards.push({
        id,
        title,
        file,
        width,
        height,
        x,
        y,
        ...(typeof aObj.preset === 'string' && aObj.preset.trim() ? { preset: aObj.preset.trim() } : {}),
        ...(typeof aObj.notes === 'string' && aObj.notes.trim() ? { notes: aObj.notes.trim() } : {}),
        ...(typeof aObj.updatedAt === 'string' && aObj.updatedAt.trim() ? { updatedAt: aObj.updatedAt.trim() } : {}),
      });
    }

    pages.push({ id: pageId, name: rawPageName, artboards });
  }

  if (pages.length === 0) {
    pages.push({
      id: DEFAULT_CANVAS_PAGE_ID,
      name: DEFAULT_CANVAS_PAGE_NAME,
      artboards: [],
    });
  }

  const title = typeof obj.title === 'string' && obj.title.trim()
    ? obj.title.trim()
    : fallbackTitle?.trim() || undefined;
  const revision = typeof obj.revision === 'number' && Number.isInteger(obj.revision) && obj.revision >= 0
    ? obj.revision
    : 0;
  const updatedAt = typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
    ? obj.updatedAt.trim()
    : nowIso;

  return {
    version: CANVAS_SCHEMA_VERSION,
    ...(title ? { title } : {}),
    updatedAt,
    revision,
    pages,
  };
}

/**
 * Reconcile a persisted canvas manifest with the project's live HTML files:
 * appends any newly created standalone HTML deliverables that are not yet
 * referenced on any page, without disturbing existing artboard coordinates.
 */
export function reconcileCanvasWithProjectFiles(
  manifest: CanvasManifest,
  files: ReadonlyArray<CanvasCandidateFile>,
): CanvasManifest {
  const referenced = new Set<string>();
  const allIds = new Set<string>();
  for (const page of manifest.pages) {
    for (const ab of page.artboards) {
      referenced.add(normalizeRelPath(ab.file).toLowerCase());
      allIds.add(ab.id);
    }
  }

  const unplaced = files
    .filter(isPreviewableCanvasHtmlFile)
    .map((f) => normalizeRelPath(f.path ?? f.name))
    .filter((rel) => !referenced.has(rel.toLowerCase()));

  if (unplaced.length === 0) return manifest;

  const pages = manifest.pages.map((p) => ({
    ...p,
    artboards: [...p.artboards],
  }));
  const targetPage = pages[0]!;
  for (const file of unplaced) {
    const id = slugifyArtboardId(file, allIds);
    allIds.add(id);
    const { width, height, preset } = inferArtboardSizeFromFileName(file);
    const pos = computeNextArtboardPosition(targetPage.artboards, width, height);
    targetPage.artboards.push({
      id,
      title: artboardTitleFromFileName(file),
      file,
      width,
      height,
      x: pos.x,
      y: pos.y,
      ...(preset ? { preset } : {}),
    });
  }

  return {
    ...manifest,
    pages,
  };
}

/**
 * Conflict-safe field-level merge for concurrent human + agent canvas edits.
 *
 * When a writer submits an update based on a stale revision (e.g., an agent
 * appends 5 social-graphic artboards while the user dragged the hero artboard),
 * preserve `current`'s `(x, y)` coordinates for artboards that already existed
 * in `current`, accept updated titles/dimensions/files from `incoming`, and
 * append any newly introduced artboards cleanly without clobbering manual layout.
 */
export function mergeCanvasManifests(
  current: CanvasManifest,
  incoming: CanvasManifest,
  nowIso = new Date().toISOString(),
): CanvasManifest {
  const currentCoordsById = new Map<string, { x: number; y: number }>();
  const currentCoordsByFile = new Map<string, { x: number; y: number }>();
  for (const page of current.pages) {
    for (const ab of page.artboards) {
      currentCoordsById.set(ab.id, { x: ab.x, y: ab.y });
      currentCoordsByFile.set(normalizeRelPath(ab.file).toLowerCase(), { x: ab.x, y: ab.y });
    }
  }

  const mergedPages: CanvasPage[] = incoming.pages.map((page) => {
    const existingPage = current.pages.find((p) => p.id === page.id);
    const mergedArtboards: CanvasArtboard[] = [];
    const seenIds = new Set<string>();

    for (const ab of page.artboards) {
      const normalizedFile = normalizeRelPath(ab.file).toLowerCase();
      const preserved =
        currentCoordsById.get(ab.id) ?? currentCoordsByFile.get(normalizedFile);
      seenIds.add(ab.id);
      mergedArtboards.push({
        ...ab,
        x: preserved ? preserved.x : ab.x,
        y: preserved ? preserved.y : ab.y,
      });
    }

    // Keep any artboards that were concurrently added on `current` in this page
    // and absent from the stale `incoming` snapshot.
    if (existingPage) {
      for (const curAb of existingPage.artboards) {
        if (seenIds.has(curAb.id)) continue;
        const alreadyByFile = mergedArtboards.some(
          (m) => normalizeRelPath(m.file).toLowerCase() === normalizeRelPath(curAb.file).toLowerCase(),
        );
        if (!alreadyByFile) {
          mergedArtboards.push(curAb);
          seenIds.add(curAb.id);
        }
      }
    }

    return {
      ...page,
      artboards: mergedArtboards,
    };
  });

  // Preserve extra pages that exist only on current.
  for (const curPage of current.pages) {
    if (!mergedPages.some((p) => p.id === curPage.id)) {
      mergedPages.push(curPage);
    }
  }

  return {
    version: CANVAS_SCHEMA_VERSION,
    title: incoming.title ?? current.title,
    updatedAt: nowIso,
    revision: Math.max(current.revision, incoming.revision) + 1,
    pages: mergedPages,
  };
}
