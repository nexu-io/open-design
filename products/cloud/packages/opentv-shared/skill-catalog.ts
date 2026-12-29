import { API_ENDPOINTS } from './api-environment.ts';
import type { AspectRatio } from './types.ts';

export const SKILL_CATALOG_SCHEMA_VERSION = 1 as const;
export const SKILL_CATALOG_NAMESPACE = 'opentv-skills' as const;
export const DEFAULT_HOSTED_SKILLS_ORIGIN = API_ENDPOINTS.prod.releases;
export const DEFAULT_HOSTED_SKILLS_PREFIX = 'open-tv/skills';
export const DEFAULT_HOSTED_SKILLS_CATALOG_URL = `${DEFAULT_HOSTED_SKILLS_ORIGIN}/${DEFAULT_HOSTED_SKILLS_PREFIX}/main/catalog.json`;

export const SKILL_CATEGORIES = [
  'film-directing',
  'short-drama',
  'comic-anime',
  'commercial',
  'gaming-pv',
  'music-mv',
  'workflow-ops',
] as const;

export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export const SKILL_MEDIA_TYPES = ['video', 'image', 'text', 'audio', 'workflow'] as const;
export type SkillMediaType = (typeof SKILL_MEDIA_TYPES)[number];

export const SKILL_EXECUTION_BOUNDARIES = [
  'plan-only',
  'canvas-confirm',
  'full-pipeline-confirm',
] as const;
export type SkillExecutionBoundary = (typeof SKILL_EXECUTION_BOUNDARIES)[number];

export interface SkillCategoryMeta {
  id: SkillCategory;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
}

export const SKILL_CATEGORY_CATALOG: readonly SkillCategoryMeta[] = [
  {
    id: 'film-directing',
    labelZh: '专业影视',
    labelEn: 'Film & Directing',
    descriptionZh: '镜头语言设计、分镜脚本拆解、选角定妆与动作调度。',
    descriptionEn: 'Cinematography, storyboard breakdowns, casting sheets, and action blocking.',
  },
  {
    id: 'short-drama',
    labelZh: '短剧创作',
    labelEn: 'Short Drama',
    descriptionZh: '9:16 竖屏短剧、前 3 秒黄金钩子与低成本全流程成片。',
    descriptionEn: '9:16 vertical short dramas, 3-second viral hooks, and 1/10-cost production.',
  },
  {
    id: 'comic-anime',
    labelZh: '漫剧动漫',
    labelEn: 'Motion Comic & Anime',
    descriptionZh: '国风赛博与二次元漫剧定妆、条漫关键帧与 2.5D 动态化。',
    descriptionEn: 'Guofeng cyber & anime character consistency, comic panels, and 2.5D motion.',
  },
  {
    id: 'commercial',
    labelZh: '商业广告',
    labelEn: 'Commercial & Ads',
    descriptionZh: '15 秒带货买量成片、口播对口型与商业产品棚拍大片。',
    descriptionEn: '15s UGC/performance ads, lip-sync testimonials, and studio product showcases.',
  },
  {
    id: 'gaming-pv',
    labelZh: '游戏 PV',
    labelEn: 'Gaming & PV',
    descriptionZh: '游戏实机素材联动、概念 CG 切镜与燃向预告片混剪。',
    descriptionEn: 'Gameplay capture remixing, concept cutaways, and high-impact game trailers.',
  },
  {
    id: 'music-mv',
    labelZh: '音乐 MV',
    labelEn: 'Music & MV',
    descriptionZh: 'BPM 节拍分镜规划、视觉卡点、对口型表演与声画合成。',
    descriptionEn: 'BPM beat-synced storyboards, vocal lip-sync scenes, and music video cuts.',
  },
  {
    id: 'workflow-ops',
    labelZh: '画布提效',
    labelEn: 'Canvas & Ops',
    descriptionZh: '无限画布总导演、发射前资产巡检、提示词诊断与画幅重构。',
    descriptionEn: 'Canvas director orchestration, pre-flight asset audits, and prompt/aspect refactors.',
  },
] as const;

export interface SkillFileManifestEntry {
  path: string;
  bytes: number;
  sha256: string;
  mediaType?: string;
  objectKey?: string;
}

export interface SkillAuthor {
  name: string;
  official?: boolean;
}

export interface SkillCatalogEntry {
  id: string;
  resourceSlug: string;
  slashCommand: string;
  version: string;
  category: SkillCategory;
  mediaType: SkillMediaType;
  executionBoundary: SkillExecutionBoundary;
  triggersGenerationCost: boolean;
  estimatedCostHint?: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  applicableScenariosZh: string[];
  applicableScenariosEn: string[];
  requiredInputsZh: string[];
  requiredInputsEn: string[];
  expectedDeliverablesZh: string[];
  expectedDeliverablesEn: string[];
  starterPromptZh: string;
  starterPromptEn: string;
  mcpTools: string[];
  recommendedModels: string[];
  aspectRatios: AspectRatio[];
  tags: string[];
  author: SkillAuthor;
  featured?: boolean;
  coverImage?: string;
  entryFile: string;
  files: SkillFileManifestEntry[];
}

export interface SkillCatalogManifest {
  schemaVersion: 1;
  namespace: typeof SKILL_CATALOG_NAMESPACE;
  catalogVersion: string;
  generatedAt: string;
  sourceCommit?: string;
  hostedBaseUrl?: string;
  categories: SkillCategoryMeta[];
  skills: SkillCatalogEntry[];
}

export type SkillOrigin = 'official' | 'hosted' | 'custom';

export interface SkillRecord extends SkillCatalogEntry {
  origin: SkillOrigin;
  enabled: boolean;
  installedHosts: string[];
  resourceUri: string;
  coverUrl?: string;
}

export interface SkillDetail extends SkillRecord {
  markdown: string;
  activeFilePath: string;
  fileContents?: Record<string, string>;
}

export interface SkillCatalogSourceInfo {
  mode: 'repository' | 'hosted' | 'cached' | 'bundled-fallback';
  catalogVersion: string;
  catalogUrl?: string;
  generatedAt?: string;
  lastSyncedAt?: string;
  stale?: boolean;
  warning?: string;
}

export interface SkillInstallTargetInfo {
  id: string;
  labelZh: string;
  labelEn: string;
  skillsDirectory: string;
  hostsLabel: string;
}

export const SKILL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
export const SKILL_SLASH_PATTERN = /^\/[a-z0-9][a-z0-9-]{1,38}$/;
export const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

export const ALLOWED_SKILL_TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
]);

export const ALLOWED_SKILL_RASTER_IMAGE_EXTENSIONS = new Set([
  '.webp',
  '.png',
  '.jpg',
  '.jpeg',
]);

export const ALLOWED_SKILL_FILE_EXTENSIONS = new Set([
  ...ALLOWED_SKILL_TEXT_EXTENSIONS,
  ...ALLOWED_SKILL_RASTER_IMAGE_EXTENSIONS,
  '.svg',
]);

export const SKILL_COVER_CANDIDATE_PATHS = [
  'assets/cover.webp',
  'assets/cover.png',
  'assets/cover.jpg',
  'assets/cover.jpeg',
  'cover.webp',
  'cover.png',
  'cover.jpg',
  'cover.jpeg',
] as const;

export function isSkillTextFilePath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  return ALLOWED_SKILL_TEXT_EXTENSIONS.has(lower.slice(dotIdx));
}

export function isSkillRasterImagePath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  return ALLOWED_SKILL_RASTER_IMAGE_EXTENSIONS.has(lower.slice(dotIdx));
}

export function detectSkillCoverImage(
  files: ReadonlyArray<Pick<SkillFileManifestEntry, 'path'>>,
): string | undefined {
  const fileSet = new Set(files.map((f) => f.path));
  for (const candidate of SKILL_COVER_CANDIDATE_PATHS) {
    if (fileSet.has(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export function isSkillCategory(value: unknown): value is SkillCategory {
  return typeof value === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(value);
}

export function isSkillMediaType(value: unknown): value is SkillMediaType {
  return typeof value === 'string' && (SKILL_MEDIA_TYPES as readonly string[]).includes(value);
}

export function isSkillExecutionBoundary(value: unknown): value is SkillExecutionBoundary {
  return (
    typeof value === 'string' &&
    (SKILL_EXECUTION_BOUNDARIES as readonly string[]).includes(value)
  );
}

export function isSafeSkillRelativePath(relPath: string): boolean {
  if (!relPath || typeof relPath !== 'string') return false;
  if (relPath.includes('\0') || relPath.includes('\\')) return false;
  if (relPath.startsWith('/') || relPath.endsWith('/')) return false;
  const segments = relPath.split('/');
  if (segments.length === 0 || segments.length > 6) return false;
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return false;
    if (seg.startsWith('.')) return false;
    if (!/^[A-Za-z0-9._-]+$/.test(seg)) return false;
  }
  const lower = relPath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  const ext = lower.slice(dotIdx);
  return ALLOWED_SKILL_FILE_EXTENSIONS.has(ext);
}

export function buildSkillResourceUri(resourceSlug: string): string {
  return `opentv://skills/${resourceSlug}`;
}

/** Fail closed for analytics: only emit real IDs for confirmed official/hosted catalog skills. */
export function publicSkillTrackingId(
  skill?: { id: string; origin: SkillOrigin } | null,
): string {
  return skill && (skill.origin === 'official' || skill.origin === 'hosted')
    ? skill.id
    : 'custom';
}

export function parseSkillFrontmatter(markdown: string): {
  name?: string;
  description?: string;
  body: string;
} {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx < 0) {
    return { body: normalized };
  }
  const header = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trimStart();
  let name: string | undefined;
  let description: string | undefined;
  for (const line of header.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const rawVal = line.slice(colon + 1).trim();
    const val = rawVal.replace(/^['"]|['"]$/g, '');
    if (key === 'name' && val) name = val;
    if (key === 'description' && val) description = val;
  }
  return { name, description, body };
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((item) => typeof item === 'string' && item.trim().length > 0);
}

function isNonEmptyStringArray(val: unknown): val is string[] {
  return isStringArray(val) && val.length > 0;
}

const VALID_ASPECT_RATIOS = new Set(['auto', '9:16', '16:9', '1:1', '4:3', '3:4']);

// Parse only zoned ISO timestamps. Date.parse alone normalizes dates such as February 30.
export function isSkillCatalogTime(value: unknown): value is string {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  const date = value.slice(0, 10);
  return new Date(date).toISOString().slice(0, 10) === date;
}

// A client with a slow clock must still be able to read its own bundle offline.
export const SKILL_CATALOG_CLOCK_SKEW_MS = 5 * 60_000;

export function validateSkillCatalogManifest(raw: unknown): {
  ok: true;
  manifest: SkillCatalogManifest;
} | {
  ok: false;
  errors: string[];
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Catalog manifest must be a JSON object'] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== SKILL_CATALOG_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${SKILL_CATALOG_SCHEMA_VERSION}`);
  }
  if (obj.namespace !== SKILL_CATALOG_NAMESPACE) {
    errors.push(`namespace must be "${SKILL_CATALOG_NAMESPACE}"`);
  }
  if (!isNonEmptyString(obj.catalogVersion)) {
    errors.push('catalogVersion must be a non-empty string');
  }
  if (!isSkillCatalogTime(obj.generatedAt)) {
    errors.push('generatedAt must be a valid ISO timestamp with a time zone');
  }
  if (obj.hostedBaseUrl !== undefined && !isNonEmptyString(obj.hostedBaseUrl)) {
    errors.push('hostedBaseUrl must be a non-empty string when present');
  }
  if (!Array.isArray(obj.categories) || obj.categories.length === 0) {
    errors.push('categories must be a non-empty array');
  } else {
    for (const [cIdx, cRaw] of obj.categories.entries()) {
      if (!cRaw || typeof cRaw !== 'object' || Array.isArray(cRaw)) {
        errors.push(`categories[${cIdx}] must be an object`);
        continue;
      }
      const c = cRaw as Record<string, unknown>;
      if (
        !isSkillCategory(c.id) ||
        !isNonEmptyString(c.labelZh) ||
        !isNonEmptyString(c.labelEn) ||
        !isNonEmptyString(c.descriptionZh) ||
        !isNonEmptyString(c.descriptionEn)
      ) {
        errors.push(`categories[${cIdx}] is missing required localized category fields`);
      }
    }
  }
  if (!Array.isArray(obj.skills) || obj.skills.length === 0) {
    errors.push('skills must be a non-empty array');
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const seenSlashes = new Set<string>();

  for (const [idx, entryRaw] of (obj.skills as unknown[]).entries()) {
    const prefix = `skills[${idx}]`;
    if (!entryRaw || typeof entryRaw !== 'object' || Array.isArray(entryRaw)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    const e = entryRaw as Record<string, unknown>;
    if (!isNonEmptyString(e.id) || !SKILL_SLUG_PATTERN.test(e.id)) {
      errors.push(`${prefix}.id "${String(e.id)}" must match ${SKILL_SLUG_PATTERN}`);
    } else if (seenIds.has(e.id)) {
      errors.push(`Duplicate skill id "${e.id}"`);
    } else {
      seenIds.add(e.id);
    }

    if (!isNonEmptyString(e.resourceSlug) || !SKILL_SLUG_PATTERN.test(e.resourceSlug)) {
      errors.push(`${prefix}.resourceSlug "${String(e.resourceSlug)}" is invalid`);
    } else if (seenSlugs.has(e.resourceSlug)) {
      errors.push(`Duplicate resourceSlug "${e.resourceSlug}"`);
    } else {
      seenSlugs.add(e.resourceSlug);
    }

    if (!isNonEmptyString(e.slashCommand) || !SKILL_SLASH_PATTERN.test(e.slashCommand)) {
      errors.push(`${prefix}.slashCommand "${String(e.slashCommand)}" is invalid`);
    } else if (seenSlashes.has(e.slashCommand)) {
      errors.push(`Duplicate slashCommand "${e.slashCommand}"`);
    } else {
      seenSlashes.add(e.slashCommand);
    }

    if (!isSkillCategory(e.category)) {
      errors.push(`${prefix}.category "${String(e.category)}" is unsupported`);
    }
    if (!isSkillMediaType(e.mediaType)) {
      errors.push(`${prefix}.mediaType "${String(e.mediaType)}" is unsupported`);
    }
    if (!isSkillExecutionBoundary(e.executionBoundary)) {
      errors.push(`${prefix}.executionBoundary "${String(e.executionBoundary)}" is unsupported`);
    }
    if (typeof e.triggersGenerationCost !== 'boolean') {
      errors.push(`${prefix}.triggersGenerationCost must be a boolean`);
    }
    if (!isNonEmptyString(e.version)) {
      errors.push(`${prefix}.version must be a non-empty string`);
    }
    if (
      !e.author ||
      typeof e.author !== 'object' ||
      Array.isArray(e.author) ||
      !isNonEmptyString((e.author as Record<string, unknown>).name)
    ) {
      errors.push(`${prefix}.author.name must be a non-empty string`);
    }
    if (!isNonEmptyString(e.titleZh) || !isNonEmptyString(e.titleEn)) {
      errors.push(`${prefix} requires titleZh and titleEn`);
    }
    if (!isNonEmptyString(e.summaryZh) || !isNonEmptyString(e.summaryEn)) {
      errors.push(`${prefix} requires summaryZh and summaryEn`);
    }
    if (!isNonEmptyStringArray(e.applicableScenariosZh) || !isNonEmptyStringArray(e.applicableScenariosEn)) {
      errors.push(`${prefix} requires non-empty applicableScenariosZh and applicableScenariosEn`);
    }
    if (!isNonEmptyStringArray(e.requiredInputsZh) || !isNonEmptyStringArray(e.requiredInputsEn)) {
      errors.push(`${prefix} requires non-empty requiredInputsZh and requiredInputsEn`);
    }
    if (!isNonEmptyStringArray(e.expectedDeliverablesZh) || !isNonEmptyStringArray(e.expectedDeliverablesEn)) {
      errors.push(`${prefix} requires non-empty expectedDeliverablesZh and expectedDeliverablesEn`);
    }
    if (!isNonEmptyString(e.starterPromptZh) || !isNonEmptyString(e.starterPromptEn)) {
      errors.push(`${prefix} requires starterPromptZh and starterPromptEn`);
    }
    if (!isStringArray(e.tags)) {
      errors.push(`${prefix}.tags must be a string array`);
    }
    if (
      !Array.isArray(e.aspectRatios) ||
      !e.aspectRatios.every((ar) => typeof ar === 'string' && VALID_ASPECT_RATIOS.has(ar))
    ) {
      errors.push(`${prefix}.aspectRatios must be an array of supported AspectRatio values`);
    }
    if (!Array.isArray(e.mcpTools) || !e.mcpTools.every((t) => isNonEmptyString(t))) {
      errors.push(`${prefix}.mcpTools must be a string array`);
    }
    if (!Array.isArray(e.recommendedModels) || !e.recommendedModels.every((m) => isNonEmptyString(m))) {
      errors.push(`${prefix}.recommendedModels must be a string array`);
    }
    if (e.entryFile !== 'SKILL.md') {
      errors.push(`${prefix}.entryFile must be "SKILL.md"`);
    }
    if (!Array.isArray(e.files) || e.files.length === 0) {
      errors.push(`${prefix}.files must be a non-empty array`);
    } else {
      let hasEntry = false;
      const seenPaths = new Set<string>();
      for (const [fIdx, fRaw] of e.files.entries()) {
        if (!fRaw || typeof fRaw !== 'object' || Array.isArray(fRaw)) {
          errors.push(`${prefix}.files[${fIdx}] must be an object`);
          continue;
        }
        const f = fRaw as Record<string, unknown>;
        if (!isNonEmptyString(f.path) || !isSafeSkillRelativePath(f.path)) {
          errors.push(`${prefix}.files[${fIdx}].path "${String(f.path)}" is unsafe or unsupported`);
        } else {
          if (seenPaths.has(f.path)) {
            errors.push(`${prefix} duplicate file path "${f.path}"`);
          }
          seenPaths.add(f.path);
          if (f.path === e.entryFile) hasEntry = true;
        }
        if (typeof f.bytes !== 'number' || !Number.isInteger(f.bytes) || f.bytes <= 0) {
          errors.push(`${prefix}.files[${fIdx}].bytes must be a positive integer`);
        }
        if (!isNonEmptyString(f.sha256) || !SHA256_HEX_PATTERN.test(f.sha256)) {
          errors.push(`${prefix}.files[${fIdx}].sha256 must be a 64-char lowercase hex digest`);
        } else if (f.objectKey !== undefined && f.objectKey !== `objects/${f.sha256}`) {
          errors.push(`${prefix}.files[${fIdx}].objectKey must equal "objects/${f.sha256}"`);
        }
      }
      if (!hasEntry) {
        errors.push(`${prefix}.files must include entryFile "SKILL.md"`);
      }
      if (e.coverImage !== undefined) {
        if (!isNonEmptyString(e.coverImage) || !isSafeSkillRelativePath(e.coverImage) || !isSkillRasterImagePath(e.coverImage)) {
          errors.push(`${prefix}.coverImage "${String(e.coverImage)}" must be a safe raster image path (.webp/.png/.jpg/.jpeg)`);
        } else if (!seenPaths.has(e.coverImage)) {
          errors.push(`${prefix}.coverImage "${e.coverImage}" must be listed in ${prefix}.files`);
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, manifest: obj as unknown as SkillCatalogManifest };
}
