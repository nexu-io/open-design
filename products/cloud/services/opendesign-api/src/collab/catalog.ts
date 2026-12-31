import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CloudError } from '../contracts/errors.js';

export interface DesignTemplateFile {
  path: string;
  content: string;
  contentType: string;
}

export interface DesignTemplateSummary {
  templateId: string;
  title: string;
  entryPath: string;
  description?: string;
  category?: string;
  scenario?: string;
  mode?: string;
  tags?: readonly string[];
  builtIn?: boolean;
  previewPosterUrl?: string;
  previewVideoUrl?: string;
  previewDurationMs?: number;
  previewHoldMs?: number;
}

export interface DesignTemplate extends DesignTemplateSummary {
  files: readonly DesignTemplateFile[];
}

export interface DesignSystemPreviewPage {
  path: string;
  role: string;
  title: string;
}

export interface DesignSystemSummary {
  id: string;
  name: string;
  category: string;
  description: string;
  swatches: readonly string[];
  previewPages: readonly DesignSystemPreviewPage[];
  readOnly: true;
}

export interface DesignSystemDetail extends DesignSystemSummary {
  designMd: string;
  tokensCss: string | null;
}

const CATALOG_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const SAFE_PREVIEW_PAGES = new Set(['colors.html', 'typography.html', 'spacing.html', 'components.html']);
const SAFE_BAKED_ASSET_PATH = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)+$/i;
const DEFAULT_BAKED_PREVIEWS_BASE_URL = 'https://repo-assets.open-design.ai/plugin-previews';
const SWATCH_TOKEN_ORDER = ['--bg', '--surface', '--fg', '--accent', '--primary', '--border'] as const;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT_CANDIDATES = [
  process.cwd(),
  path.resolve(MODULE_DIR, '../..'),
  path.resolve(MODULE_DIR, '../../..'),
  path.resolve(MODULE_DIR, '../../../..'),
  path.resolve(MODULE_DIR, '../../../../..'),
];

export const STARTER_TEMPLATES: readonly DesignTemplate[] = [
  {
    templateId: 'blank',
    title: 'Blank page',
    entryPath: 'index.html',
    category: 'Starter',
    description: 'Start from a clean HTML canvas.',
    builtIn: true,
    files: [{
      path: 'index.html',
      contentType: 'text/html',
      content: '<!doctype html><meta charset="utf-8"><title>Untitled</title><main></main>',
    }],
  },
  {
    templateId: 'portfolio',
    title: 'Portfolio',
    entryPath: 'index.html',
    category: 'Starter',
    description: 'Minimal portfolio starter page with clean typography.',
    builtIn: true,
    files: [
      {
        path: 'index.html',
        contentType: 'text/html',
        content: '<!doctype html><meta charset="utf-8"><title>Portfolio</title>' +
          '<link rel="stylesheet" href="style.css"><main><h1>Selected work</h1><p>My first project</p></main>',
      },
      {
        path: 'style.css',
        contentType: 'text/css',
        content: 'main { max-width: 60rem; margin: 12vh auto; padding: 2rem; font: 1.25rem system-ui; }',
      },
    ],
  },
];

function validCatalogId(value: string): boolean {
  return CATALOG_ID_PATTERN.test(value) && !value.includes('..');
}

function resolveCatalogDir(envKey: string, folderName: string): string | null {
  const configured = process.env[envKey]?.trim();
  if (configured && existsSync(configured)) return path.resolve(configured);
  const candidates = folderName === 'design-templates'
    ? ['design-templates', 'library/design/templates']
    : folderName === 'design-systems'
      ? ['data/design-systems', 'services/opendesign-api/data/design-systems', 'design-systems', 'library/design/systems']
      : [folderName];
  for (const name of candidates) {
    for (const base of REPO_ROOT_CANDIDATES) {
      const candidate = path.resolve(base, name);
      try {
        if (existsSync(candidate) && statSync(candidate).isDirectory()) return candidate;
      } catch {
        // Ignore inaccessible candidate paths.
      }
    }
  }
  return null;
}

function resolveCatalogFile(envKey: string, relativePath: string): string | null {
  const configured = process.env[envKey]?.trim();
  if (configured && existsSync(configured)) return path.resolve(configured);
  const candidates = relativePath === 'data/plugin-previews/manifest.json'
    ? ['data/plugin-previews/manifest.json', 'services/opendesign-api/data/plugin-previews/manifest.json']
    : [relativePath];
  for (const rel of candidates) {
    for (const base of REPO_ROOT_CANDIDATES) {
      const candidate = path.resolve(base, rel);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      } catch {
        // Ignore inaccessible candidate paths.
      }
    }
  }
  return null;
}

interface BakedPreviewMeta {
  previewPosterUrl?: string;
  previewVideoUrl?: string;
  previewDurationMs?: number;
  previewHoldMs?: number;
}

const bakedPreviewCache = new Map<string, ReadonlyMap<string, BakedPreviewMeta>>();

function resolveBakedPreviewBaseUrl(): string {
  const raw = process.env.OD_PLUGIN_PREVIEWS_BASE_URL?.trim();
  const base = raw && /^https?:\/\//i.test(raw) ? raw : DEFAULT_BAKED_PREVIEWS_BASE_URL;
  return base.replace(/\/+$/, '');
}

function safeBakedUrl(baseUrl: string, rel: unknown): string | undefined {
  if (typeof rel !== 'string') return undefined;
  const trimmed = rel.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('..') || !SAFE_BAKED_ASSET_PATH.test(trimmed)) return undefined;
  return `${baseUrl}/${trimmed}`;
}

function positiveFiniteMs(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function loadBakedPreviewMap(): ReadonlyMap<string, BakedPreviewMeta> {
  const manifestPath = resolveCatalogFile('OD_PLUGIN_PREVIEWS_MANIFEST', 'data/plugin-previews/manifest.json');
  const baseUrl = resolveBakedPreviewBaseUrl();
  const cacheKey = `${manifestPath ?? '__none__'}|${baseUrl}`;
  const cached = bakedPreviewCache.get(cacheKey);
  if (cached) return cached;

  const map = new Map<string, BakedPreviewMeta>();
  if (manifestPath) {
    const raw = readUtf8(manifestPath);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          previews?: Record<string, { video?: unknown; poster?: unknown; durationMs?: unknown; holdMs?: unknown }>;
        };
        const previews = parsed.previews;
        if (previews && typeof previews === 'object') {
          for (const [key, entry] of Object.entries(previews)) {
            if (!entry || typeof entry !== 'object') continue;
            const previewPosterUrl = safeBakedUrl(baseUrl, entry.poster);
            const previewVideoUrl = safeBakedUrl(baseUrl, entry.video);
            if (!previewPosterUrl && !previewVideoUrl) continue;
            const previewDurationMs = positiveFiniteMs(entry.durationMs);
            const previewHoldMs = positiveFiniteMs(entry.holdMs);
            map.set(key, {
              ...(previewPosterUrl ? { previewPosterUrl } : {}),
              ...(previewVideoUrl ? { previewVideoUrl } : {}),
              ...(previewDurationMs !== undefined ? { previewDurationMs } : {}),
              ...(previewHoldMs !== undefined ? { previewHoldMs } : {}),
            });
          }
        }
      } catch {
        // Ignore malformed manifest and fall back to HTML previews.
      }
    }
  }
  bakedPreviewCache.set(cacheKey, map);
  return map;
}

function readUtf8(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function titleFromSlug(slug: string): string {
  return slug
    .replace(/^html-ppt-/, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function parseSkillFrontmatter(markdown: string): {
  name?: string;
  description?: string;
  scenario?: string;
  mode?: string;
  tags: string[];
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match) return { tags: [] };
  const lines = match[1]!.split(/\r?\n/);
  let name: string | undefined;
  let description: string | undefined;
  let scenario: string | undefined;
  let mode: string | undefined;
  const tags: string[] = [];
  let inDescription = false;
  let inTriggers = false;
  const descLines: string[] = [];

  for (const raw of lines) {
    if (inDescription) {
      if (/^\s+/.test(raw)) {
        descLines.push(raw.trim());
        continue;
      }
      inDescription = false;
      description = descLines.join(' ').trim() || undefined;
    }
    if (inTriggers) {
      const item = /^\s+-\s+(.+)$/.exec(raw);
      if (item) {
        const cleaned = item[1]!.trim().replace(/^["']|["']$/g, '');
        if (cleaned) tags.push(cleaned);
        continue;
      }
      inTriggers = false;
    }
    const kv = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(raw);
    if (kv) {
      const key = kv[1]!;
      const value = kv[2]!.trim().replace(/^["']|["']$/g, '');
      if (key === 'name' && value) name = value;
      else if (key === 'description') {
        if (value === '|' || value === '>') inDescription = true;
        else if (value) description = value;
      } else if (key === 'triggers') {
        inTriggers = true;
      }
      continue;
    }
    const nested = /^\s+(scenario|mode):\s*(.+)$/.exec(raw);
    if (nested) {
      const value = nested[2]!.trim().replace(/^["']|["']$/g, '');
      if (nested[1] === 'scenario' && value) scenario = value;
      if (nested[1] === 'mode' && value) mode = value;
    }
  }
  if (inDescription && descLines.length) description = descLines.join(' ').trim() || undefined;
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(scenario ? { scenario } : {}),
    ...(mode ? { mode } : {}),
    tags: tags.slice(0, 8),
  };
}

function categoryForTemplate(slug: string, scenario?: string, mode?: string): string {
  if (slug.startsWith('html-ppt-') || mode === 'deck' || scenario === 'presentation') return 'Presentation';
  if (scenario === 'marketing' || scenario === 'landing') return 'Marketing';
  if (scenario === 'operations' || scenario === 'dashboard' || scenario === 'analytics') return 'Dashboard';
  if (scenario === 'product' || scenario === 'mobile' || scenario === 'app') return 'Product UI';
  if (scenario === 'editorial' || scenario === 'content' || scenario === 'report') return 'Editorial';
  if (scenario) return titleFromSlug(scenario);
  if (mode) return titleFromSlug(mode);
  return 'General';
}

interface BundledTemplateRecord {
  summary: DesignTemplateSummary;
  htmlPath?: string;
  inlineFiles?: readonly DesignTemplateFile[];
}

interface BundledDesignSystemRecord {
  summary: DesignSystemSummary;
  dir: string;
  designFile: string;
  tokensFile: string | null;
}

const templateCache = new Map<string, { list: readonly BundledTemplateRecord[]; byId: ReadonlyMap<string, BundledTemplateRecord> }>();
const designSystemCache = new Map<string, { list: readonly BundledDesignSystemRecord[]; byId: ReadonlyMap<string, BundledDesignSystemRecord> }>();

function loadTemplateIndex(rootDir: string | null) {
  const bakedPreviews = loadBakedPreviewMap();
  const cacheKey = `${rootDir ?? '__builtin_only__'}|${bakedPreviews.size}|${resolveBakedPreviewBaseUrl()}`;
  const cached = templateCache.get(cacheKey);
  if (cached) return cached;

  const list: BundledTemplateRecord[] = STARTER_TEMPLATES.map(({ files, ...summary }) => ({
    summary,
    inlineFiles: files,
  }));
  const byId = new Map<string, BundledTemplateRecord>(list.map(item => [item.summary.templateId, item]));

  if (rootDir) {
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(rootDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
      if (!validCatalogId(entry.name) || byId.has(entry.name)) continue;
      const dir = path.join(rootDir, entry.name);
      type OpenDesignManifestMeta = {
        title?: string;
        description?: string;
        tags?: string[];
        od?: {
          mode?: string;
          scenario?: string;
          preview?: { entry?: string };
        };
      };
      let odMeta: OpenDesignManifestMeta | null = null;
      const odJsonRaw = readUtf8(path.join(dir, 'open-design.json'));
      if (odJsonRaw) {
        try {
          odMeta = JSON.parse(odJsonRaw) as OpenDesignManifestMeta;
        } catch {
          odMeta = null;
        }
      }
      const previewEntry = odMeta?.od?.preview?.entry?.trim().replace(/^\.\//, '');
      const candidateHtmlPaths = [
        path.join(dir, 'example.html'),
        ...(previewEntry && !previewEntry.includes('..') && !path.isAbsolute(previewEntry)
          ? [path.join(dir, previewEntry)]
          : []),
        path.join(dir, 'index.html'),
      ];
      const htmlPath = candidateHtmlPaths.find(p => existsSync(p));
      if (!htmlPath) continue;

      const skillRaw = readUtf8(path.join(dir, 'SKILL.md')) ?? '';
      const fm = parseSkillFrontmatter(skillRaw);
      type TplJsonMeta = { name?: string; tagline?: string; mood?: string[]; occasion?: string[] };
      let tplMeta: TplJsonMeta | null = null;
      const tplJsonRaw = readUtf8(path.join(dir, 'template.json'));
      if (tplJsonRaw) {
        try {
          tplMeta = JSON.parse(tplJsonRaw) as TplJsonMeta;
        } catch {
          tplMeta = null;
        }
      }

      const mode = fm.mode || odMeta?.od?.mode?.trim() || undefined;
      const scenario = fm.scenario || odMeta?.od?.scenario?.trim() || undefined;
      const title = tplMeta?.name?.trim() || odMeta?.title?.trim() || titleFromSlug(entry.name);
      const description =
        tplMeta?.tagline?.trim()
        || fm.description?.slice(0, 220)
        || odMeta?.description?.trim().slice(0, 220);
      const tags = [
        ...new Set([
          ...(tplMeta?.mood ?? []),
          ...(tplMeta?.occasion ?? []),
          ...fm.tags,
          ...(Array.isArray(odMeta?.tags) ? odMeta.tags.filter((t): t is string => typeof t === 'string') : []),
        ]),
      ].slice(0, 8);
      const baked = bakedPreviews.get(`example-${entry.name}`) ?? bakedPreviews.get(entry.name);
      const record: BundledTemplateRecord = {
        summary: {
          templateId: entry.name,
          title,
          entryPath: 'index.html',
          ...(description ? { description } : {}),
          category: categoryForTemplate(entry.name, scenario, mode),
          ...(mode ? { mode } : {}),
          ...(scenario ? { scenario } : {}),
          ...(tags.length ? { tags } : {}),
          ...(baked ?? {}),
          builtIn: true,
        },
        htmlPath,
      };
      list.push(record);
      byId.set(entry.name, record);
    }
  }

  const index = { list, byId };
  templateCache.set(cacheKey, index);
  return index;
}

function extractSwatches(dir: string, tokensFile: string | null, designTokensFile: string | null): string[] {
  const byName = new Map<string, string>();
  if (designTokensFile) {
    const raw = readUtf8(path.join(dir, designTokensFile));
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { tokens?: Array<{ name?: string; value?: string; type?: string }> };
        for (const token of parsed.tokens ?? []) {
          if (typeof token.name === 'string' && typeof token.value === 'string') {
            const val = token.value.trim();
            if (HEX_COLOR_PATTERN.test(val)) byName.set(token.name.trim(), val);
          }
        }
      } catch {
        // Fallback to tokens.css parsing.
      }
    }
  }
  if (byName.size === 0 && tokensFile) {
    const css = readUtf8(path.join(dir, tokensFile)) ?? '';
    const regex = /(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,8})\b/gi;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(css)) !== null) {
      if (!byName.has(match[1]!)) byName.set(match[1]!, match[2]!);
    }
  }
  const picked: string[] = [];
  for (const key of SWATCH_TOKEN_ORDER) {
    const val = byName.get(key);
    if (val && !picked.includes(val.toLowerCase())) picked.push(val);
    if (picked.length >= 5) break;
  }
  if (picked.length < 4) {
    for (const val of byName.values()) {
      if (!picked.some(existing => existing.toLowerCase() === val.toLowerCase())) picked.push(val);
      if (picked.length >= 5) break;
    }
  }
  return picked;
}

function loadDesignSystemIndex(rootDir: string | null) {
  const cacheKey = rootDir ?? '__empty__';
  const cached = designSystemCache.get(cacheKey);
  if (cached) return cached;

  const list: BundledDesignSystemRecord[] = [];
  const byId = new Map<string, BundledDesignSystemRecord>();

  if (rootDir) {
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(rootDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
      if (!validCatalogId(entry.name)) continue;
      const dir = path.join(rootDir, entry.name);
      const manifestRaw = readUtf8(path.join(dir, 'manifest.json'));
      if (!manifestRaw) continue;
      try {
        const manifest = JSON.parse(manifestRaw) as {
          id?: string;
          name?: string;
          category?: string;
          description?: string;
          files?: { design?: string; tokens?: string; designTokens?: string; components?: string };
          preview?: { pages?: Array<{ path?: string; role?: string; title?: string }> };
        };
        const id = (manifest.id ?? entry.name).trim();
        if (!validCatalogId(id) || byId.has(id)) continue;
        const designFile = manifest.files?.design ?? 'DESIGN.md';
        if (!existsSync(path.join(dir, designFile))) continue;
        const tokensFile = manifest.files?.tokens && existsSync(path.join(dir, manifest.files.tokens))
          ? manifest.files.tokens
          : existsSync(path.join(dir, 'tokens.css')) ? 'tokens.css' : null;
        const designTokensFile = manifest.files?.designTokens && existsSync(path.join(dir, manifest.files.designTokens))
          ? manifest.files.designTokens
          : existsSync(path.join(dir, 'design-tokens.json')) ? 'design-tokens.json' : null;

        const previewPages: DesignSystemPreviewPage[] = [];
        if (existsSync(path.join(dir, 'components.html'))) {
          previewPages.push({ path: 'components.html', role: 'components', title: 'Components' });
        }
        for (const page of manifest.preview?.pages ?? []) {
          const baseName = page.path ? path.basename(page.path) : '';
          if (SAFE_PREVIEW_PAGES.has(baseName) && existsSync(path.join(dir, 'preview', baseName))) {
            previewPages.push({
              path: baseName,
              role: page.role || baseName.replace(/\.html$/, ''),
              title: page.title || titleFromSlug(baseName.replace(/\.html$/, '')),
            });
          }
        }

        const record: BundledDesignSystemRecord = {
          summary: {
            id,
            name: (manifest.name ?? titleFromSlug(id)).trim(),
            category: (manifest.category ?? 'General').trim(),
            description: (manifest.description ?? '').trim(),
            swatches: extractSwatches(dir, tokensFile, designTokensFile),
            previewPages,
            readOnly: true,
          },
          dir,
          designFile,
          tokensFile,
        };
        list.push(record);
        byId.set(id, record);
      } catch {
        // Skip malformed manifests without failing the catalog.
      }
    }
  }

  const index = { list, byId };
  designSystemCache.set(cacheKey, index);
  return index;
}

export function listBundledTemplateSummaries(rootDir = resolveCatalogDir('OD_DESIGN_TEMPLATES_DIR', 'design-templates')): readonly DesignTemplateSummary[] {
  return loadTemplateIndex(rootDir).list.map(item => item.summary);
}

export function resolveBundledTemplate(
  templateId: string,
  rootDir = resolveCatalogDir('OD_DESIGN_TEMPLATES_DIR', 'design-templates'),
): DesignTemplate | null {
  if (!validCatalogId(templateId)) return null;
  const record = loadTemplateIndex(rootDir).byId.get(templateId);
  if (!record) return null;
  if (record.inlineFiles) {
    return { ...record.summary, files: record.inlineFiles };
  }
  if (!record.htmlPath) return null;
  const html = readUtf8(record.htmlPath);
  if (html === null) return null;
  return {
    ...record.summary,
    files: [{ path: 'index.html', contentType: 'text/html', content: html }],
  };
}

export function readBundledTemplatePreviewHtml(
  templateId: string,
  rootDir = resolveCatalogDir('OD_DESIGN_TEMPLATES_DIR', 'design-templates'),
): string {
  const resolved = resolveBundledTemplate(templateId, rootDir);
  if (!resolved) throw new CloudError('NOT_FOUND', 'Template not found');
  const entry = resolved.files.find(f => f.path === resolved.entryPath) ?? resolved.files[0];
  if (!entry) throw new CloudError('NOT_FOUND', 'Template preview unavailable');
  // Only /preview is public. Serve the bundled dashboard inside an iframe-only
  // example directly, without resolving arbitrary URLs from template markup.
  let html = entry.content;
  const dashboardShell = /<body>\s*<iframe\s+src=["']\.\/assets\/template\.html["'][^>]*>\s*<\/iframe>\s*<\/body>/i;
  if (rootDir && html.includes('./assets/template.html') && dashboardShell.test(html.replace(/<!--[\s\S]*?-->/g, ''))) {
    const dashboard = readUtf8(path.join(rootDir, templateId, 'assets', 'template.html'));
    if (dashboard === null) throw new CloudError('NOT_FOUND', 'Template preview unavailable');
    html = dashboard;
  }
  // Sandboxed thumbnails cannot run the examples’ IntersectionObserver.
  // Only change preview responses, leaving editable project files untouched.
  if (html.includes('.reveal')) {
    return html.replace(/<\/head>/i,
      '<noscript><style>.reveal{opacity:1!important;transform:none!important;filter:none!important}</style></noscript></head>');
  }
  return html;
}

export function listBundledDesignSystems(
  rootDir = resolveCatalogDir('OD_DESIGN_SYSTEMS_DIR', 'design-systems'),
): readonly DesignSystemSummary[] {
  return loadDesignSystemIndex(rootDir).list.map(item => item.summary);
}

function resolveBundledDesignSystemRecord(
  rawId: string,
  rootDir: string | null,
) {
  if (typeof rawId !== 'string') return null;
  const stripped = rawId.trim().replace(/^(?:catalog:|design-system:)/i, '').trim();
  if (!stripped || stripped.includes('\0') || stripped.includes('/') || stripped.includes('\\') || stripped.includes('..')) {
    return null;
  }
  const index = loadDesignSystemIndex(rootDir);
  if (validCatalogId(stripped)) {
    const exact = index.byId.get(stripped);
    if (exact) return exact;
  }
  const lower = stripped.toLowerCase();
  const slugified = lower.replace(/[\s_]+/g, '-');
  const bySlug = index.list.find(item =>
    item.summary.id.toLowerCase() === lower || item.summary.id.toLowerCase() === slugified);
  if (bySlug) return bySlug;
  const byName = index.list.filter(item => item.summary.name.trim().toLowerCase() === lower);
  return byName.length === 1 ? byName[0] : null;
}

export function getBundledDesignSystem(
  id: string,
  rootDir = resolveCatalogDir('OD_DESIGN_SYSTEMS_DIR', 'design-systems'),
): DesignSystemDetail {
  const record = resolveBundledDesignSystemRecord(id, rootDir);
  if (!record) throw new CloudError('NOT_FOUND', 'Design system not found');
  const designMd = readUtf8(path.join(record.dir, record.designFile)) ?? '';
  const tokensCss = record.tokensFile ? readUtf8(path.join(record.dir, record.tokensFile)) : null;
  return {
    ...record.summary,
    designMd,
    tokensCss,
  };
}

const TOKENS_LINK_PATTERN = /<link\b[^>]*\bhref=["'](?:\.\.?\/)?tokens\.css["'][^>]*\/?>/gi;

function inlineDesignSystemTokens(html: string, tokensCss: string | null): string {
  if (!tokensCss) return html;
  const safeCss = tokensCss.replace(/<\/style/gi, '<\\/style');
  const styleTag = `<style data-od-inlined="tokens.css">\n${safeCss}\n</style>`;
  if (TOKENS_LINK_PATTERN.test(html)) {
    TOKENS_LINK_PATTERN.lastIndex = 0;
    return html.replace(TOKENS_LINK_PATTERN, () => styleTag);
  }
  const headClose = /<\/head>/i.exec(html);
  if (headClose) {
    return html.slice(0, headClose.index) + styleTag + '\n' + html.slice(headClose.index);
  }
  return styleTag + '\n' + html;
}

export function readBundledDesignSystemPreviewHtml(
  id: string,
  page: string,
  rootDir = resolveCatalogDir('OD_DESIGN_SYSTEMS_DIR', 'design-systems'),
): string {
  if (!validCatalogId(id) || !SAFE_PREVIEW_PAGES.has(page)) {
    throw new CloudError('NOT_FOUND', 'Design system preview not found');
  }
  const record = loadDesignSystemIndex(rootDir).byId.get(id);
  if (!record) throw new CloudError('NOT_FOUND', 'Design system not found');
  const filePath = page === 'components.html'
    ? path.join(record.dir, 'components.html')
    : path.join(record.dir, 'preview', page);
  const resolved = path.resolve(filePath);
  const rel = path.relative(record.dir, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new CloudError('NOT_FOUND', 'Design system preview not found');
  }
  const html = readUtf8(resolved);
  if (html === null) throw new CloudError('NOT_FOUND', 'Design system preview not found');
  const tokensCss = record.tokensFile ? readUtf8(path.join(record.dir, record.tokensFile)) : null;
  return inlineDesignSystemTokens(html, tokensCss);
}

export function readBundledDesignSystemComponentsHtml(
  id: string,
  rootDir = resolveCatalogDir('OD_DESIGN_SYSTEMS_DIR', 'design-systems'),
): string | null {
  const record = resolveBundledDesignSystemRecord(id, rootDir);
  if (!record) return null;
  const html = readUtf8(path.join(record.dir, 'components.html'));
  if (!html) return null;
  const tokensCss = record.tokensFile ? readUtf8(path.join(record.dir, record.tokensFile)) : null;
  return inlineDesignSystemTokens(html, tokensCss);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildDesignSystemStarterHtml(system: DesignSystemDetail): string {
  const swatchesHtml = system.swatches.map(hex =>
    `<span class="swatch"><i style="background:${escapeHtml(hex)}"></i><code>${escapeHtml(hex)}</code></span>`,
  ).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(system.name)} — Design Starter</title>
${system.tokensCss ? '<link rel="stylesheet" href="tokens.css" />' : ''}
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background: var(--bg, #ffffff);
    color: var(--fg, #111111);
    font-family: var(--font-body, system-ui, -apple-system, sans-serif);
    padding: 48px 24px;
  }
  .wrap { max-width: 960px; margin: 0 auto; display: grid; gap: 24px; }
  .badge {
    display: inline-block; width: fit-content; padding: 6px 12px;
    border-radius: var(--radius-sm, 999px);
    background: var(--surface, #f5f5f5);
    border: 1px solid var(--border, rgba(128,128,128,.2));
    font-size: 13px; color: var(--muted, inherit);
  }
  h1 {
    margin: 0;
    font-family: var(--font-display, var(--font-body, system-ui, sans-serif));
    font-size: clamp(32px, 5vw, 56px);
    line-height: 1.08;
    letter-spacing: -0.02em;
  }
  p.lead { margin: 0; max-width: 62ch; font-size: 18px; line-height: 1.6; opacity: 0.82; }
  .actions { display: flex; flex-wrap: wrap; gap: 12px; }
  .btn-primary {
    padding: 12px 20px; border: 0; cursor: pointer; font-weight: 600;
    border-radius: var(--radius, 10px);
    background: var(--accent, var(--primary, #111111));
    color: var(--accent-fg, #ffffff);
  }
  .btn-secondary {
    padding: 12px 20px; cursor: pointer; font-weight: 500;
    border-radius: var(--radius, 10px);
    background: var(--surface, transparent);
    color: var(--fg, inherit);
    border: 1px solid var(--border, rgba(128,128,128,.3));
  }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; }
  .card {
    padding: 20px;
    border-radius: var(--radius-md, var(--radius, 14px));
    background: var(--surface, rgba(128,128,128,.06));
    border: 1px solid var(--border, rgba(128,128,128,.2));
  }
  .card h2 { margin: 0 0 8px; font-size: 16px; }
  .card p { margin: 0; font-size: 14px; line-height: 1.5; opacity: 0.78; }
  .swatches { display: flex; flex-wrap: wrap; gap: 10px; }
  .swatch {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 6px 10px; border-radius: 8px;
    background: var(--surface, rgba(128,128,128,.08));
    border: 1px solid var(--border, rgba(128,128,128,.2));
    font-size: 12px;
  }
  .swatch i { display: inline-block; width: 16px; height: 16px; border-radius: 4px; border: 1px solid rgba(128,128,128,.25); }
</style>
</head>
<body>
  <main class="wrap">
    <span class="badge">${escapeHtml(system.category)} · ${escapeHtml(system.name)}</span>
    <h1>${escapeHtml(system.name)}</h1>
    <p class="lead">${escapeHtml(system.description || 'Built with official design tokens. Edit visually or ask Pilot to build pages following DESIGN.md.')}</p>
    <div class="actions">
      <button class="btn-primary" type="button">Primary action</button>
      <button class="btn-secondary" type="button">Secondary action</button>
    </div>
    ${swatchesHtml ? `<section class="swatches" aria-label="Color tokens">${swatchesHtml}</section>` : ''}
    <section class="grid">
      <article class="card"><h2>Tokens ready</h2><p><code>tokens.css</code> and <code>DESIGN.md</code> are bundled in this project for visual edits and AI Pilot.</p></article>
      <article class="card"><h2>Visual &amp; AI workflow</h2><p>Click any element to refine copy or styles, or prompt Pilot to generate full pages in this brand system.</p></article>
    </section>
  </main>
</body>
</html>`;
}
