import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CANVAS_MANIFEST_FILENAME,
  CANVAS_SCHEMA_VERSION,
  DEFAULT_CANVAS_PAGE_ID,
  DEFAULT_CANVAS_PAGE_NAME,
  computeNextArtboardPosition,
  deriveAutoCanvasManifest,
  mergeCanvasManifests,
  normalizeCanvasManifest,
  reconcileCanvasWithProjectFiles,
  slugifyArtboardId,
  type CanvasArtboard,
  type CanvasCandidateFile,
  type CanvasManifest,
  type CanvasMutationResponse,
  type CreateCanvasArtboardRequest,
  type CreateCanvasArtboardResponse,
  type PatchCanvasArtboardRequest,
  type ProjectCanvasResponse,
  type SaveProjectCanvasRequest,
} from '@open-design/contracts';
import { validateProjectPath } from '../projects.js';

function resolveSafeProjectFile(projectDir: string, relPath: string): string | null {
  const safeRel = validateProjectPath(relPath);
  if (!safeRel) return null;
  const resolved = path.resolve(projectDir, safeRel);
  const root = path.resolve(projectDir);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return null;
  return resolved;
}

function canvasManifestPath(projectDir: string): string {
  return path.join(projectDir, CANVAS_MANIFEST_FILENAME);
}

async function readRawCanvasManifest(
  projectDir: string,
  fallbackTitle?: string,
): Promise<CanvasManifest | null> {
  try {
    const raw = await readFile(canvasManifestPath(projectDir), 'utf8');
    const parsed = JSON.parse(raw);
    return normalizeCanvasManifest(parsed, fallbackTitle);
  } catch {
    return null;
  }
}

async function writeCanvasManifest(projectDir: string, manifest: CanvasManifest): Promise<void> {
  await mkdir(projectDir, { recursive: true });
  await writeFile(canvasManifestPath(projectDir), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildBlankArtboardHtml(title: string, width: number, height: number): string {
  const safeTitle = escapeHtml(title);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${width}, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      min-height: 100%;
      background: #fafafa;
      color: #18181b;
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    }
    .artboard-root {
      width: ${width}px;
      min-height: ${height}px;
      padding: 48px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .artboard-kicker {
      font-size: 12px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #71717a;
      font-weight: 600;
    }
    .artboard-title {
      margin: 12px 0 0;
      font-size: clamp(28px, 4.5vw, 56px);
      line-height: 1.08;
      letter-spacing: -0.03em;
      font-weight: 700;
    }
    .artboard-meta {
      font-size: 13px;
      color: #71717a;
    }
  </style>
</head>
<body>
  <main class="artboard-root">
    <div>
      <div class="artboard-kicker">Artboard</div>
      <h1 class="artboard-title">${safeTitle}</h1>
    </div>
    <div class="artboard-meta">${width} × ${height}</div>
  </main>
</body>
</html>
`;
}

function nextArtboardFileName(
  title: string,
  existingFiles: ReadonlyArray<CanvasCandidateFile>,
): string {
  const taken = new Set(existingFiles.map((f) => (f.path ?? f.name).toLowerCase()));
  const stem = title
    .toLowerCase()
    .replace(/\.html?$/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'artboard';
  for (let i = 1; i < 1000; i += 1) {
    const candidate = i === 1 ? `${stem}.html` : `${stem}-${i}.html`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}-${Date.now()}.html`;
}

export async function getProjectCanvas(
  projectDir: string,
  files: ReadonlyArray<CanvasCandidateFile>,
  projectTitle?: string,
): Promise<ProjectCanvasResponse> {
  const persisted = await readRawCanvasManifest(projectDir, projectTitle);
  if (persisted) {
    return {
      manifest: reconcileCanvasWithProjectFiles(persisted, files),
      source: 'manifest',
      persisted: true,
    };
  }
  return {
    manifest: deriveAutoCanvasManifest(files, projectTitle),
    source: 'auto',
    persisted: false,
  };
}

export async function saveProjectCanvas(
  projectDir: string,
  req: SaveProjectCanvasRequest,
  projectTitle?: string,
): Promise<CanvasMutationResponse> {
  const normalized = normalizeCanvasManifest(req.manifest, projectTitle);
  if (!normalized) {
    throw new Error('invalid canvas manifest');
  }
  const existing = await readRawCanvasManifest(projectDir, projectTitle);
  const nowIso = new Date().toISOString();

  const shouldMerge =
    existing !== null
    && req.mergeStrategy !== 'replace'
    && (req.baseRevision !== undefined ? req.baseRevision < existing.revision : req.mergeStrategy === 'merge-layout');

  let finalManifest: CanvasManifest;
  let mergedFromConflict = false;
  if (shouldMerge && existing) {
    finalManifest = mergeCanvasManifests(existing, normalized, nowIso);
    mergedFromConflict = true;
  } else {
    finalManifest = {
      ...normalized,
      version: CANVAS_SCHEMA_VERSION,
      updatedAt: nowIso,
      revision: (existing?.revision ?? normalized.revision) + 1,
    };
  }

  await writeCanvasManifest(projectDir, finalManifest);
  return {
    manifest: finalManifest,
    ...(mergedFromConflict ? { mergedFromConflict: true } : {}),
  };
}

export async function createCanvasArtboard(
  projectDir: string,
  req: CreateCanvasArtboardRequest,
  files: ReadonlyArray<CanvasCandidateFile>,
  projectTitle?: string,
): Promise<CreateCanvasArtboardResponse> {
  const currentResp = await getProjectCanvas(projectDir, files, projectTitle);
  const manifest: CanvasManifest = {
    ...currentResp.manifest,
    pages: currentResp.manifest.pages.map((p) => ({
      ...p,
      artboards: [...p.artboards],
    })),
  };

  if (manifest.pages.length === 0) {
    manifest.pages.push({
      id: DEFAULT_CANVAS_PAGE_ID,
      name: DEFAULT_CANVAS_PAGE_NAME,
      artboards: [],
    });
  }

  const targetPage = req.pageId
    ? manifest.pages.find((p) => p.id === req.pageId) ?? manifest.pages[0]!
    : manifest.pages[0]!;

  const allIds = new Set<string>();
  for (const p of manifest.pages) {
    for (const ab of p.artboards) allIds.add(ab.id);
  }

  const rawFile = req.file?.trim()
    ? req.file.trim().replace(/\\/g, '/').replace(/^\/+/, '')
    : nextArtboardFileName(req.title, files);

  const safeTarget = resolveSafeProjectFile(projectDir, rawFile);
  if (!safeTarget) {
    throw new Error('invalid artboard file path');
  }

  const width = Math.max(120, Math.min(16000, Math.round(req.width)));
  const height = Math.max(120, Math.min(16000, Math.round(req.height)));
  const pos =
    typeof req.x === 'number' && Number.isFinite(req.x) && typeof req.y === 'number' && Number.isFinite(req.y)
      ? { x: Math.round(req.x), y: Math.round(req.y) }
      : computeNextArtboardPosition(targetPage.artboards, width, height);

  let createdFile: string | undefined;
  const fileExists = files.some((f) => (f.path ?? f.name).toLowerCase() === rawFile.toLowerCase());
  if (!fileExists || typeof req.html === 'string') {
    await mkdir(path.dirname(safeTarget), { recursive: true });
    const html = typeof req.html === 'string' && req.html.trim().length > 0
      ? req.html
      : buildBlankArtboardHtml(req.title.trim() || 'Untitled', width, height);
    await writeFile(safeTarget, html, 'utf8');
    createdFile = rawFile;
  }

  const nowIso = new Date().toISOString();
  const id = req.id?.trim() && !allIds.has(req.id.trim())
    ? req.id.trim()
    : slugifyArtboardId(req.title || rawFile, allIds);

  const artboard: CanvasArtboard = {
    id,
    title: req.title.trim() || rawFile,
    file: rawFile,
    width,
    height,
    x: pos.x,
    y: pos.y,
    ...(req.preset?.trim() ? { preset: req.preset.trim() } : {}),
    updatedAt: nowIso,
  };

  targetPage.artboards.push(artboard);
  const nextManifest: CanvasManifest = {
    ...manifest,
    updatedAt: nowIso,
    revision: manifest.revision + 1,
  };
  await writeCanvasManifest(projectDir, nextManifest);
  return {
    manifest: nextManifest,
    artboard,
    ...(createdFile ? { createdFile } : {}),
  };
}

export async function patchCanvasArtboard(
  projectDir: string,
  artboardId: string,
  patch: PatchCanvasArtboardRequest,
  files: ReadonlyArray<CanvasCandidateFile>,
  projectTitle?: string,
): Promise<CanvasMutationResponse | null> {
  const currentResp = await getProjectCanvas(projectDir, files, projectTitle);
  const pages = currentResp.manifest.pages.map((p) => ({
    ...p,
    artboards: p.artboards.map((a) => ({ ...a })),
  }));

  let found = false;
  const nowIso = new Date().toISOString();
  for (const page of pages) {
    if (patch.pageId && page.id !== patch.pageId) continue;
    const idx = page.artboards.findIndex((a) => a.id === artboardId);
    if (idx === -1) continue;
    const target = page.artboards[idx]!;
    if (typeof patch.x === 'number' && Number.isFinite(patch.x)) target.x = Math.round(patch.x);
    if (typeof patch.y === 'number' && Number.isFinite(patch.y)) target.y = Math.round(patch.y);
    if (typeof patch.width === 'number' && Number.isFinite(patch.width) && patch.width > 0) {
      target.width = Math.max(120, Math.min(16000, Math.round(patch.width)));
    }
    if (typeof patch.height === 'number' && Number.isFinite(patch.height) && patch.height > 0) {
      target.height = Math.max(120, Math.min(16000, Math.round(patch.height)));
    }
    if (typeof patch.title === 'string' && patch.title.trim()) {
      target.title = patch.title.trim();
    }
    if (typeof patch.file === 'string' && patch.file.trim()) {
      const rel = patch.file.trim().replace(/\\/g, '/').replace(/^\/+/, '');
      if (!resolveSafeProjectFile(projectDir, rel)) {
        throw new Error('invalid artboard file path');
      }
      target.file = rel;
    }
    if (typeof patch.preset === 'string') target.preset = patch.preset.trim() || undefined;
    if (typeof patch.notes === 'string') target.notes = patch.notes;
    target.updatedAt = nowIso;
    found = true;
    break;
  }

  if (!found) return null;

  const nextManifest: CanvasManifest = {
    ...currentResp.manifest,
    updatedAt: nowIso,
    revision: currentResp.manifest.revision + 1,
    pages,
  };
  await writeCanvasManifest(projectDir, nextManifest);
  return { manifest: nextManifest };
}

export async function deleteCanvasArtboard(
  projectDir: string,
  artboardId: string,
  options: { deleteFile?: boolean },
  files: ReadonlyArray<CanvasCandidateFile>,
  projectTitle?: string,
): Promise<CanvasMutationResponse | null> {
  const currentResp = await getProjectCanvas(projectDir, files, projectTitle);
  let removed: CanvasArtboard | null = null;
  const pages = currentResp.manifest.pages.map((p) => {
    const nextArtboards = p.artboards.filter((a) => {
      if (a.id === artboardId) {
        removed = a;
        return false;
      }
      return true;
    });
    return { ...p, artboards: nextArtboards };
  });

  if (!removed) return null;

  if (options.deleteFile) {
    const targetFile = (removed as CanvasArtboard).file;
    const safePath = resolveSafeProjectFile(projectDir, targetFile);
    if (safePath) {
      await unlink(safePath).catch(() => {});
    }
  }

  const nextManifest: CanvasManifest = {
    ...currentResp.manifest,
    updatedAt: new Date().toISOString(),
    revision: currentResp.manifest.revision + 1,
    pages,
  };
  await writeCanvasManifest(projectDir, nextManifest);
  return { manifest: nextManifest };
}
