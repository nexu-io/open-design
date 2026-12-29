import { randomUUID } from 'node:crypto';
import { readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { importedFontDeclaration } from './import-font.ts';
import { fontFaces, loadFontParser, readFontFile } from './studio-fonts.ts';

type Finding = { code: string; severity: string; message: string; file?: string; fixHint?: string };

async function projectAssets(root: string) {
  const manifest = path.join(root, 'motion-assets.json');
  if (await realpath(manifest) !== manifest || (await stat(manifest)).size > 2_000_000) return [];
  const assets = JSON.parse(await readFile(manifest, 'utf8'));
  return Array.isArray(assets) ? assets : [];
}

export async function hasImportedProjectFonts(directory: string) {
  const assets = await projectAssets(await realpath(directory)).catch(() => []);
  return assets.some(asset => typeof asset?.font?.family === 'string');
}

/** Resolve one verified local face without writing to the authored project. */
export async function resolveProjectFont(runtimeRoot: string, directory: string, findings: Finding[], compositionPath = 'index.html') {
  if (compositionPath !== 'index.html') return false;
  const errors = findings.filter(finding => finding.severity === 'error');
  const finding = errors[0];
  if (errors.length !== 1 || finding?.code !== 'font_family_without_font_face' || !finding.file) return false;
  const root = await realpath(directory);
  const htmlPath = path.join(root, 'index.html');
  if (await realpath(htmlPath) !== htmlPath) return false;
  const html = await readFile(htmlPath, 'utf8');
  const head = /^\s*(?:<!doctype\s+html\s*>\s*)?(?:<html(?:\s[^<>]*)?>\s*)?<head\s*>/i.exec(html);
  if (!head || /<base\b/i.test(html)) return false;
  const family = /^Font family used without @font-face declaration: ([\p{L}\p{N} _-]{1,100})\. These are not/u.exec(finding.message)?.[1];
  if (!family) return false;

  if (await realpath(path.resolve(directory, finding.file)) !== htmlPath) return false;
  finding.fixHint = `Import the matching font resource or add an explicit @font-face declaration. Automatic repair requires exactly one valid local font matching "${family}".`;
  const assets = await projectAssets(root);
  const matching = assets.filter(asset => typeof asset?.font?.family === 'string' && asset.font.family.toLowerCase() === family.toLowerCase());
  if (matching.length !== 1) {
    if (matching.length > 1) finding.fixHint = `Found ${matching.length} imported fonts matching "${family}". Choose the intended local font and add an explicit @font-face declaration.`;
    return false;
  }
  const fontPath = matching[0].path;
  if (typeof fontPath !== 'string' || !/^assets\/fonts\/[a-f0-9-]{36}\.(?:ttf|otf|woff2?)$/.test(fontPath)) return false;
  const file = path.join(root, fontPath);
  if (await realpath(file) !== file || (await stat(file)).size > 16_000_000) return false;
  const faces = fontFaces(await readFontFile(file), loadFontParser(runtimeRoot));
  const face = faces[0];
  if (faces.length !== 1 || face.family.toLowerCase() !== family.toLowerCase() || !/^\d{1,4}(?: \d{1,4})?$/.test(face.weight)) return false;

  const css = `<style>${importedFontDeclaration(face, fontPath)}</style>`;
  return { css, htmlPath, html: head[0] + css + html.slice(head[0].length) };
}

/** Called only on a job's private project copy. */
export async function repairSnapshotFont(runtimeRoot: string, directory: string, findings: Finding[], compositionPath = 'index.html') {
  const font = await resolveProjectFont(runtimeRoot, directory, findings, compositionPath);
  if (!font) return false;
  const temp = path.join(path.dirname(font.htmlPath), '.export-font-' + randomUUID());
  try {
    await writeFile(temp, font.html, { flag: 'wx', mode: 0o600 });
    await rename(temp, font.htmlPath);
  } finally { await rm(temp, { force: true }); }
  return true;
}
