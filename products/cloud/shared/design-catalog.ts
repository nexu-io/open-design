/**
 * Read-only catalogue of the Design Studio library under library/design: scenario guides,
 * starter templates, design systems, design Skills and craft references. Ported from
 * Open Design (Apache-2.0, see library/design/NOTICE.md). Node-only; synchronous reads
 * are cached in memory per library root.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  designRoutes, designScenarios, isDesignScenario,
  type DesignScenarioId, type DesignSkillSummary, type DesignSystemSummary, type DesignTemplateSummary,
} from './design-project.ts';
import { extractCssCustomProperties } from './design-system-audit.ts';
import { normalizeSearchText, rankSearchResults, type SearchDocumentInput } from './fuzzy-search.ts';

export const designLibraryRoot = fileURLToPath(new URL('../library/design', import.meta.url));

export const DESIGN_CATALOG_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const isDesignCatalogId = (value: unknown): value is string => typeof value === 'string' && DESIGN_CATALOG_ID.test(value) && !value.includes('..');

type TemplateRecord = Omit<DesignTemplateSummary, 'previewUrl'>;
type SystemRecord = Omit<DesignSystemSummary, 'previewUrl'> & { preview?: string | null };
type SkillRecord = DesignSkillSummary;
type CatalogFile<K extends string, T> = { schemaVersion: number } & { [key in K]: T[] };

export type DesignScenarioGuide = (typeof designScenarios)[number] & { guide: string };
export type DesignTemplateFileEntry = { path: string; size: number };
export type DesignTemplateDetail = DesignTemplateSummary & { dir: string; files: string[]; readme: string | null };
export type DesignSystemDetail = DesignSystemSummary & { designMd: string; tokensCss: string | null };
export type DesignSystemTokenSummary = { totalTokens: number; coreTokens: Record<string, string> };
export type DesignSystemMcpSummary = DesignSystemSummary & {
  files: string[];
  fileSizes: Record<string, number>;
  tokenSummary: DesignSystemTokenSummary | null;
  guideExcerpt: string;
  installHint: string;
};
export type DesignSkillDetail = DesignSkillSummary & { content: string; references: string[] };
export type DesignTemplateQuery = { scenario?: string; q?: string; limit?: number; cursor?: string };

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 48;
const TEXT_REFERENCE = /\.(md|markdown|txt|json|html?|css|js|mjs|svg|py|ts|ya?ml)$/i;
const MAX_MCP_README_CHARS = 2000;
const MAX_MCP_DESIGN_GUIDE_EXCERPT_CHARS = 1200;
const SUMMARY_CORE_TOKEN_KEYS = [
  '--bg',
  '--surface',
  '--fg',
  '--muted',
  '--accent',
  '--border',
  '--font-display',
  '--font-body',
  '--font-mono',
  '--radius',
  '--radius-md',
  '--shadow-sm',
] as const;

function readText(file: string): string | null {
  try { return readFileSync(file, 'utf8'); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return null;
    throw error;
  }
}

function readJson<T>(file: string, fallback: T): T {
  const text = readText(file);
  return text === null ? fallback : JSON.parse(text) as T;
}

/** Resolve a catalogue-relative path and refuse anything that escapes `base`. */
function inside(base: string, relative: string): string | null {
  if (typeof relative !== 'string' || !relative || relative.includes('\0') || path.isAbsolute(relative)) return null;
  const resolved = path.resolve(base, relative);
  const rel = path.relative(base, resolved);
  return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : resolved;
}

function listFiles(base: string): string[] {
  const out: string[] = [];
  const walk = (relative: string) => {
    let entries;
    try { entries = readdirSync(path.join(base, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) out.push(child);
    }
  };
  walk('');
  return out;
}

type ZhMentionStore = {
  templates: Record<string, string>;
  skills: Record<string, string>;
  systems?: Record<string, string>;
  skillAliases?: Record<string, string[]>;
  templateAliases?: Record<string, string[]>;
  systemAliases?: Record<string, string[]>;
};

const zhMentionPath = fileURLToPath(new URL('./design-mention-titles.zh-CN.json', import.meta.url));
let zhMentionsCache: ZhMentionStore | undefined;
function loadZhMentions(): ZhMentionStore {
  return zhMentionsCache ??= readJson<ZhMentionStore>(
    zhMentionPath,
    { templates: {}, skills: {}, systems: {}, skillAliases: {}, templateAliases: {}, systemAliases: {} },
  );
}

/**
 * Cohesive bilingual design-movement clusters used to keep style searches precise
 * (preventing the shared coarse `visual-styles` cluster from equating distinct movements
 * such as Cyberpunk, Glassmorphism, Pixel Art, and Magazine Editorial).
 */
const RAW_STYLE_CONCEPTS: readonly { id: string; terms: readonly string[] }[] = [
  {
    id: 'swiss-grid',
    terms: [
      '瑞士', '瑞士国际主义', '瑞士风格', '瑞士风', '瑞士网格', '国际主义排版', '网格排版', '栅格排版', '栅格系统', '网格系统', '模块化网格',
      'swiss international', 'swiss style', 'swiss grid', 'international typographic', '16-column grid', 'modular grid',
    ],
  },
  {
    id: 'bauhaus',
    terms: ['包豪斯', '构成主义', '红黄蓝几何', 'bauhaus', 'constructivism', 'constructivist'],
  },
  {
    id: 'brutalist',
    terms: [
      '粗野', '新粗野主义', '粗野主义', '野兽派', '工业粗野', '原始网格', '粗线网格',
      'brutalism', 'brutalist', 'neobrutalism', 'neo-brutalism', 'neobrutalist', 'raw grid', 'tactical telemetry',
    ],
  },
  {
    id: 'acid-y2k',
    terms: [
      '酸性', '酸性设计', '酸性视觉', '酸性美学', '酸性流体', '镭射', '千禧风', 'y2k', '液态金属', '铬金属', '全息箔片', '全息镭射', '虹彩流体', '棱镜色散',
      'acid design', 'acid graphics', 'y2k chrome', 'liquid metal', 'holographic foil', 'liquid iridescence', 'chromatic rays',
    ],
  },
  {
    id: 'cyberpunk-glitch',
    terms: [
      '赛博', '赛博朋克', '赛博风', '赛博终端', '黑客终端', '故障艺术', '故障风', '霓虹网格', '扫描线',
      'cyberpunk', 'cyber terminal', 'glitch title', 'glitch art', 'crt terminal', 'neon grid', 'scanlines',
    ],
  },
  {
    id: 'minimal-apple',
    terms: [
      '极简', '极简留白', '极简风', '极简主义', '苹果', '苹果风', '果味', '性冷淡风', '高奢留白', '呼吸感留白',
      'apple style', 'apple keynote', 'apple hig', 'luxe whitespace', 'minimalist whitespace', 'minimalist ui', 'quiet luxury',
    ],
  },
  {
    id: 'retro-editorial',
    terms: [
      '复古报纸', '报纸排版', '报纸风', '老报纸', '大字报', '杂志编辑风', '杂志风', '编辑风', '期刊排版', '复古小志', '复古报刊', '羊皮纸', '纽约时报',
      'newspaper', 'broadside', 'magazine', 'editorial', 'retro zine', 'parchment', 'vellum', 'nyt newsroom', 'data journalism',
    ],
  },
  {
    id: 'glassmorphism',
    terms: [
      '玻璃拟态', '毛玻璃', '磨砂玻璃', '液态玻璃', '玻璃折射', '透镜折射',
      'glassmorphism', 'frosted glass', 'liquid glass', 'glass refraction', 'backdrop blur',
    ],
  },
  {
    id: 'clay-neu-morphism',
    terms: ['粘土拟态', '黏土风', '新拟态', '拟物化', '软浮雕', 'claymorphism', 'neumorphism', 'skeumorphism', 'skeuomorphism'],
  },
  {
    id: 'memphis-pop',
    terms: ['孟菲斯', '波普', '波普艺术', '波普风', '孟菲斯波普', '多巴胺', '多巴胺撞色', '几何撞色', 'memphis', 'memphis pop', 'pop art'],
  },
  {
    id: 'oriental-ink',
    terms: [
      '国潮', '新国潮', '东方水墨', '水墨风', '水墨', '新中式', '中式美学', '东方纸墨', '东方书卷', '敦煌', '青花瓷', '靛蓝瓷', '皮影',
      'guochao', 'oriental ink', 'ink wash', 'chinese ink', 'dunhuang', 'indigo porcelain', 'shadow puppet',
    ],
  },
  {
    id: 'black-gold-exec',
    terms: [
      '黑金商务路演', '黑金商务', '黑金风', '黑金', '暗黑路演', '高端商务路演', '高奢黑金', '投行路演',
      'black gold', 'keynote black', 'golden circle', 'ib pitch', 'luxury dark', 'executive pitch',
    ],
  },
  {
    id: 'pixel-8bit',
    terms: ['像素', '像素风', '8位像素', '复古像素', '街机像素', '点阵抖动', '8-bit', '8bit', 'pixel art', 'retro arcade', 'dithered'],
  },
  {
    id: 'bento-grid',
    terms: ['便当盒', '便当盒布局', 'bento', 'bento grid', 'bento insight'],
  },
  {
    id: 'xiaohongshu-social',
    terms: ['小红书', '小红书风', '种草卡片', '种草图文', 'xiaohongshu', 'xhs'],
  },
];

interface NormalizedStyleConcept {
  readonly id: string;
  readonly terms: readonly { norm: string; compact: string; isAscii: boolean }[];
}

const DESIGN_TRAD_TO_SIMP: Record<string, string> = {
  態: '态', 義: '义', 際: '际', 東: '东', 蘋: '苹', 務: '务', 紙: '纸', 報: '报',
  雜: '杂', 誌: '志', 編: '编', 輯: '辑', 懷: '怀', 舊: '旧', 質: '质', 層: '层',
  漸: '渐', 陣: '阵', 寬: '宽', 螢: '萤', 體: '体', 藝: '艺', 術: '术', 設: '设',
  計: '计', 風: '风', 極: '极', 簡: '简', 復: '复', 國: '国', 華: '华', 網: '网',
  頁: '页', 書: '书', 畫: '画', 點: '点', 變: '变', 疊: '叠', 顏: '颜', 擬: '拟',
  賽: '赛', 藍: '蓝', 紅: '红', 黃: '黄', 綠: '绿', 銀: '银', 鐵: '铁', 屬: '属',
};

function normalizeDesignQueryText(input: string): string {
  if (!input) return '';
  let folded = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    folded += DESIGN_TRAD_TO_SIMP[ch] ?? ch;
  }
  return normalizeSearchText(folded);
}

const STYLE_CONCEPTS: readonly NormalizedStyleConcept[] = RAW_STYLE_CONCEPTS.map(concept => ({
  id: concept.id,
  terms: concept.terms
    .map(raw => {
      const norm = normalizeDesignQueryText(raw);
      return { norm, compact: norm.replace(/\s+/g, ''), isAscii: /^[a-z0-9 ]+$/.test(norm) };
    })
    .filter(entry => entry.norm.length > 0),
}));

function containsNormalizedTerm(haystackNorm: string, haystackCompact: string, term: { norm: string; compact: string; isAscii: boolean }): boolean {
  if (!haystackNorm) return false;
  if (term.isAscii) {
    const escaped = term.norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(haystackNorm);
  }
  return haystackNorm.includes(term.norm) || (term.compact.length >= 2 && haystackCompact.includes(term.compact));
}

function splitQueryClauses(rawQuery: string): string[] {
  const parts = rawQuery
    .split(/\s*(?:\/|\||、|,|，|;|\s+或\s+|\s+or\s+)\s*/i)
    .map(part => part.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts : [rawQuery.trim()];
}

function detectTriggeredConcepts(clause: string): NormalizedStyleConcept[] {
  const norm = normalizeDesignQueryText(clause);
  const compact = norm.replace(/\s+/g, '');
  if (!norm) return [];
  return STYLE_CONCEPTS.filter(concept =>
    concept.terms.some(term => containsNormalizedTerm(norm, compact, term)),
  );
}

type DesignCatalogSearchDoc = SearchDocumentInput & {
  readonly zhTitle?: string | null;
};

/**
 * Rank Design Catalog items across bilingual titles, style aliases, tags, and multi-clause
 * designer queries (such as "Swiss International / modular grid" or "Oriental ink / Guochao").
 */
function rankDesignCatalogItems<T>(
  items: readonly T[],
  rawQuery: string,
  toDoc: (item: T) => DesignCatalogSearchDoc,
): T[] {
  const trimmed = rawQuery.trim();
  if (!trimmed || items.length === 0) return [...items];

  const clauses = splitQueryClauses(trimmed);
  const docs = items.map(item => {
    const doc = toDoc(item);
    const titleNorm = normalizeDesignQueryText([doc.title, doc.zhTitle, doc.id].filter(Boolean).join(' '));
    const aliasNorm = normalizeDesignQueryText(
      [...(doc.aliases ?? []), ...(doc.tags ?? []), doc.subtitle].filter(Boolean).join(' '),
    );
    const primaryNorm = [titleNorm, aliasNorm].filter(Boolean).join(' ');
    const descNorm = normalizeDesignQueryText([doc.description, ...(doc.extra ?? [])].filter(Boolean).join(' '));
    return {
      item,
      doc,
      titleNorm,
      titleCompact: titleNorm.replace(/\s+/g, ''),
      aliasNorm,
      aliasCompact: aliasNorm.replace(/\s+/g, ''),
      primaryNorm,
      primaryCompact: primaryNorm.replace(/\s+/g, ''),
      descNorm,
      descCompact: descNorm.replace(/\s+/g, ''),
    };
  });

  // Precompute baseline fuzzy scores per clause so typo & general semantic queries continue to work.
  const clauseFuzzyScores = clauses.map(clause => {
    const foldedClause = [...clause].map(ch => DESIGN_TRAD_TO_SIMP[ch] ?? ch).join('');
    const map = new Map<T, number>();
    for (const hit of rankSearchResults(items, foldedClause, toDoc)) {
      map.set(hit.item, hit.score);
    }
    return map;
  });
  const clauseConcepts = clauses.map(detectTriggeredConcepts);

  const scored: { item: T; score: number; index: number }[] = [];

  for (let i = 0; i < docs.length; i++) {
    const entry = docs[i];
    let totalScore = 0;
    let matchedClauses = 0;

    for (let c = 0; c < clauses.length; c++) {
      const clause = clauses[c];
      const clauseNorm = normalizeDesignQueryText(clause);
      const clauseCompact = clauseNorm.replace(/\s+/g, '');
      const isAsciiClause = /^[a-z0-9 ]+$/.test(clauseNorm);
      const clauseTerm = { norm: clauseNorm, compact: clauseCompact, isAscii: isAsciiClause };

      const directTitle = clauseNorm.length >= 2 && containsNormalizedTerm(entry.titleNorm, entry.titleCompact, clauseTerm);
      const directAlias = !directTitle && clauseNorm.length >= 2 && containsNormalizedTerm(entry.aliasNorm, entry.aliasCompact, clauseTerm);
      const directDesc = !directTitle && !directAlias && clauseNorm.length >= 2 && containsNormalizedTerm(entry.descNorm, entry.descCompact, clauseTerm);

      const triggered = clauseConcepts[c];
      let conceptScore = 0;
      if (triggered.length > 0) {
        for (const concept of triggered) {
          if (concept.terms.some(term => containsNormalizedTerm(entry.titleNorm, entry.titleCompact, term))) {
            conceptScore = Math.max(conceptScore, 16);
          } else if (concept.terms.some(term => containsNormalizedTerm(entry.aliasNorm, entry.aliasCompact, term))) {
            conceptScore = Math.max(conceptScore, 12);
          } else if (concept.terms.some(term => containsNormalizedTerm(entry.descNorm, entry.descCompact, term))) {
            conceptScore = Math.max(conceptScore, 7);
          }
        }
      }

      const fuzzy = clauseFuzzyScores[c].get(entry.item) ?? 0;

      let clauseScore = 0;
      if (directTitle) {
        clauseScore = 32 + conceptScore + fuzzy;
      } else if (directAlias) {
        clauseScore = 20 + conceptScore + fuzzy;
      } else if (directDesc) {
        clauseScore = 10 + conceptScore + fuzzy;
      } else if (triggered.length > 0) {
        // When the clause names an explicit aesthetic movement, require concept alignment so broad
        // cross-style synonyms do not surface unrelated items ahead of true style matches.
        clauseScore = conceptScore > 0 ? conceptScore + fuzzy * 0.5 : 0;
      } else {
        clauseScore = fuzzy;
      }

      if (clauseScore > 0) {
        matchedClauses++;
        totalScore += clauseScore;
      }
    }

    if (matchedClauses > 0) {
      // Reward items that satisfy multiple clauses of a compound style query (e.g. "minimalist whitespace / Apple style").
      const multiClauseBonus = matchedClauses > 1 ? 1 + (matchedClauses - 1) * 0.25 : 1;
      scored.push({ item: entry.item, score: totalScore * multiClauseBonus, index: i });
    }
  }

  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored.map(entry => entry.item);
}

function createCatalog(root: string) {
  const templatesDir = path.join(root, 'templates');
  const systemsDir = path.join(root, 'systems');
  const skillsDir = path.join(root, 'skills');
  const craftDir = path.join(root, 'craft');
  const scenariosDir = path.join(root, 'scenarios');

  let templateRecords: TemplateRecord[] | undefined;
  let systemRecords: SystemRecord[] | undefined;
  let skillRecords: SkillRecord[] | undefined;
  let craftRecords: { id: string; title: string }[] | undefined;
  let scenarioGuides: DesignScenarioGuide[] | undefined;

  const loadTemplates = () => templateRecords ??= readJson<CatalogFile<'templates', TemplateRecord>>(path.join(templatesDir, 'catalog.json'), { schemaVersion: 1, templates: [] }).templates
    .filter(item => isDesignCatalogId(item.id) && isDesignScenario(item.scenario));
  const loadSystems = () => systemRecords ??= readJson<CatalogFile<'systems', SystemRecord>>(path.join(systemsDir, 'catalog.json'), { schemaVersion: 1, systems: [] }).systems
    .filter(item => isDesignCatalogId(item.id));
  const loadSkills = () => skillRecords ??= readJson<CatalogFile<'skills', SkillRecord>>(path.join(skillsDir, 'catalog.json'), { schemaVersion: 1, skills: [] }).skills
    .filter(item => isDesignCatalogId(item.id))
    .map(item => ({ ...item, scenario: isDesignScenario(item.scenario) ? item.scenario : null }));

  const templateSummary = (record: TemplateRecord): DesignTemplateSummary => ({ ...record, previewUrl: designRoutes.catalogTemplatePreview(record.id, record.entry) });
  const systemSummary = ({ preview, ...record }: SystemRecord): DesignSystemSummary => ({
    ...record,
    // Systems have no dedicated static route; a preview page, when shipped, is served by the catalog system route.
    previewUrl: preview ? `${designRoutes.catalogSystem(record.id)}/${preview}` : null,
  });

  return {
    scenarios(): DesignScenarioGuide[] {
      return scenarioGuides ??= designScenarios.map(scenario => ({ ...scenario, guide: readText(path.join(scenariosDir, `${scenario.id}.md`)) ?? '' }));
    },

    templates(opts: DesignTemplateQuery = {}): { items: DesignTemplateSummary[]; nextCursor: string | null } {
      const zh = loadZhMentions();
      const byScenario = loadTemplates().filter(item => !opts.scenario || item.scenario === opts.scenario);
      const filtered = opts.q?.trim()
        ? rankDesignCatalogItems(byScenario, opts.q, item => ({
            id: item.id,
            title: item.title,
            zhTitle: zh.templates[item.id] ?? '',
            subtitle: item.category,
            description: item.description,
            tags: [...item.tags, item.scenario],
            aliases: [zh.templates[item.id] ?? '', ...(zh.templateAliases?.[item.id] ?? [])],
          }))
        : byScenario;
      const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(Number(opts.limit) || DEFAULT_LIMIT)));
      const start = /^\d+$/.test(opts.cursor ?? '') ? Number(opts.cursor) : 0;
      const items = filtered.slice(start, start + limit).map(templateSummary);
      return { items, nextCursor: start + limit < filtered.length ? String(start + limit) : null };
    },

    template(id: string): DesignTemplateDetail | null {
      if (!isDesignCatalogId(id)) return null;
      const record = loadTemplates().find(item => item.id === id);
      const dir = record && inside(templatesDir, id);
      if (!record || !dir || !existsSync(dir)) return null;
      return { ...templateSummary(record), dir, files: listFiles(dir), readme: readText(path.join(dir, 'README.md')) };
    },

    /** Absolute path of a template file for static preview serving, or null when missing or outside the template. */
    templateFile(id: string, relative: string): string | null {
      if (!isDesignCatalogId(id) || !loadTemplates().some(item => item.id === id)) return null;
      const dir = inside(templatesDir, id);
      const file = dir && inside(dir, relative);
      try { return file && statSync(file).isFile() ? file : null; } catch { return null; }
    },

    /** File paths and byte sizes inside a template directory, sorted by relative path. */
    templateFiles(id: string): DesignTemplateFileEntry[] | null {
      const detail = this.template(id);
      if (!detail) return null;
      return detail.files.map(rel => {
        const full = path.join(detail.dir, rel);
        let size = 0;
        try { size = statSync(full).size; } catch { size = 0; }
        return { path: rel, size };
      });
    },

    /** Read one UTF-8 text file inside a template when explicitly requested by referencePath. */
    templateReference(id: string, relative: string): string | null {
      const clean = typeof relative === 'string' ? relative.trim().replace(/^\.\//, '') : '';
      if (!clean || !TEXT_REFERENCE.test(clean)) return null;
      const file = this.templateFile(id, clean);
      return file ? readText(file) : null;
    },

    systems(opts: { q?: string; category?: string } = {}): DesignSystemSummary[] {
      const zh = loadZhMentions();
      const byCategory = loadSystems().filter(item => !opts.category || item.category === opts.category);
      const matched = opts.q?.trim()
        ? rankDesignCatalogItems(byCategory, opts.q, item => ({
            id: item.id,
            title: item.title,
            zhTitle: zh.systems?.[item.id] ?? '',
            subtitle: item.category,
            description: item.description,
            aliases: [zh.systems?.[item.id] ?? '', ...(zh.systemAliases?.[item.id] ?? [])],
          }))
        : byCategory;
      return matched.map(systemSummary);
    },

    system(id: string): DesignSystemDetail | null {
      if (typeof id !== 'string') return null;
      const stripped = id.trim().replace(/^(?:catalog:|design-system:)/i, '').trim();
      if (!stripped || stripped.includes('\0') || stripped.includes('/') || stripped.includes('\\') || stripped.includes('..')) {
        return null;
      }
      const systems = loadSystems();
      let record = isDesignCatalogId(stripped) ? systems.find(item => item.id === stripped) : undefined;
      if (!record) {
        const lower = stripped.toLowerCase();
        const slugified = lower.replace(/[\s_]+/g, '-');
        record = systems.find(item => item.id.toLowerCase() === lower || item.id.toLowerCase() === slugified);
        if (!record) {
          const titleMatches = systems.filter(item => item.title.trim().toLowerCase() === lower);
          if (titleMatches.length === 1) record = titleMatches[0];
        }
      }
      if (!record || !isDesignCatalogId(record.id)) return null;
      const dir = inside(systemsDir, record.id);
      const designMd = dir ? readText(path.join(dir, 'DESIGN.md')) : null;
      if (!dir || designMd === null) return null;
      return { ...systemSummary(record), designMd, tokensCss: readText(path.join(dir, 'tokens.css')) };
    },

    /** Read one explicit Design System file ("DESIGN.md" or "tokens.css") on demand. */
    systemReference(id: string, relative: string): { path: 'DESIGN.md' | 'tokens.css'; content: string } | null {
      const detail = this.system(id);
      if (!detail) return null;
      const clean = typeof relative === 'string' ? relative.trim().replace(/^\.\//, '') : '';
      if (clean === 'DESIGN.md') return { path: 'DESIGN.md', content: detail.designMd };
      if (clean === 'tokens.css' && detail.tokensCss !== null) return { path: 'tokens.css', content: detail.tokensCss };
      return null;
    },

    skills(opts: { scenario?: string; q?: string } = {}): DesignSkillSummary[] {
      const zh = loadZhMentions();
      const byScenario = loadSkills().filter(item => !opts.scenario || item.scenario === opts.scenario);
      return opts.q?.trim()
        ? rankDesignCatalogItems(byScenario, opts.q, item => ({
            id: item.id,
            title: item.title,
            zhTitle: zh.skills[item.id] ?? '',
            subtitle: item.category,
            description: item.description,
            tags: item.scenario ? [item.scenario] : undefined,
            aliases: [zh.skills[item.id] ?? '', ...(zh.skillAliases?.[item.id] ?? [])],
          }))
        : byScenario;
    },

    skill(id: string): DesignSkillDetail | null {
      if (!isDesignCatalogId(id)) return null;
      const record = loadSkills().find(item => item.id === id);
      const dir = record && inside(skillsDir, id);
      const content = dir ? readText(path.join(dir, 'SKILL.md')) : null;
      if (!record || !dir || content === null) return null;
      return { ...record, content, references: listFiles(dir).filter(file => file !== 'SKILL.md' && TEXT_REFERENCE.test(file)) };
    },

    skillReference(id: string, relative: string): string | null {
      if (!isDesignCatalogId(id) || !loadSkills().some(item => item.id === id)) return null;
      const dir = inside(skillsDir, id);
      const file = dir && inside(dir, relative);
      return file && TEXT_REFERENCE.test(file) ? readText(file) : null;
    },

    craft(): { id: string; title: string }[] {
      return craftRecords ??= listFiles(craftDir)
        .filter(file => /^[a-z0-9][a-z0-9._-]*\.md$/.test(file) && file !== 'README.md')
        .map(file => {
          const id = file.slice(0, -3);
          const heading = /^#\s+(.+)$/m.exec(readText(path.join(craftDir, file)) ?? '')?.[1]?.trim();
          return { id, title: heading || id };
        });
    },

    craftDoc(id: string): string | null {
      if (!isDesignCatalogId(id) || id === 'README') return null;
      return readText(path.join(craftDir, `${id}.md`));
    },
  };
}

export type DesignCatalog = ReturnType<typeof createCatalog>;
const catalogs = new Map<string, DesignCatalog>();

function truncateAtBoundary(text: string, maxChars: number, suffix = '\n…'): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars);
  const lastBreak = slice.lastIndexOf('\n');
  const cut = lastBreak >= Math.floor(maxChars * 0.6) ? slice.slice(0, lastBreak) : slice;
  return `${cut.trimEnd()}${suffix}`;
}

export type DesignCatalogHintStyle = 'kernel' | 'phase1';

export function buildDesignSystemMcpSummary(
  detail: DesignSystemDetail,
  opts?: { hintStyle?: DesignCatalogHintStyle },
): DesignSystemMcpSummary {
  const { designMd, tokensCss, ...summary } = detail;
  const files: string[] = ['DESIGN.md'];
  const fileSizes: Record<string, number> = {
    'DESIGN.md': Buffer.byteLength(designMd, 'utf8'),
  };
  let tokenSummary: DesignSystemTokenSummary | null = null;
  if (tokensCss !== null) {
    files.push('tokens.css');
    fileSizes['tokens.css'] = Buffer.byteLength(tokensCss, 'utf8');
    const extracted = extractCssCustomProperties(tokensCss);
    const coreTokens: Record<string, string> = {};
    for (const key of SUMMARY_CORE_TOKEN_KEYS) {
      const val = extracted.nonEmpty.get(key);
      if (val !== undefined) coreTokens[key] = val;
    }
    tokenSummary = {
      totalTokens: extracted.nonEmpty.size,
      coreTokens,
    };
  }
  const guideExcerpt = truncateAtBoundary(
    designMd,
    MAX_MCP_DESIGN_GUIDE_EXCERPT_CHARS,
    '\n… (truncated; pass referencePath="DESIGN.md" for full guide)',
  );
  const hintStyle: DesignCatalogHintStyle = opts?.hintStyle ?? 'kernel';
  const installHint = hintStyle === 'phase1'
    ? `Pass designSystemId="${detail.id}" on openmotion_design_project(action="create", ...) for a new project, `
      + `or install onto an existing Design project server-side via openmotion_design_project(action="apply_design_system", projectId="<projectId>", designSystemId="${detail.id}") `
      + `(writes DESIGN.md + tokens.css and links ./tokens.css automatically without copying raw CSS). `
      + `Pass referencePath="DESIGN.md" or referencePath="tokens.css" only when you need raw file contents.`
    : `Pass designSystemId="${detail.id}" on opendesign_project_write(studio="design", action="create", ...) for a new project, `
      + `or install onto an existing Design project server-side via opendesign_asset_write(action="acquire_catalog", catalogId="design-system:${detail.id}", params={ projectId: "<projectId>" }) `
      + `(writes DESIGN.md + tokens.css and links ./tokens.css automatically without copying raw CSS). `
      + `Pass referencePath="DESIGN.md" or referencePath="tokens.css" only when you need raw file contents.`;
  return {
    ...summary,
    files,
    fileSizes,
    tokenSummary,
    guideExcerpt,
    installHint,
  };
}

export type DesignTemplateMcpLookupResult =
  | { kind: 'not_found' }
  | { kind: 'reference_not_found'; referencePath: string }
  | {
      kind: 'ok';
      payload: {
        template: Omit<DesignTemplateDetail, 'dir'>;
        entry: string;
        files: DesignTemplateFileEntry[];
        hint: string;
        referencePath?: string;
        referenceContent?: string;
      };
    };

/**
 * Build a compact MCP response for a Design Studio template lookup.
 * Omits `entryContent` and server filesystem `dir` by default; reads a specific text file only when
 * `referencePath` is explicitly requested.
 */
export function buildDesignTemplateMcpDetail(
  catalog: DesignCatalog,
  id: string,
  referencePath?: string,
  opts?: { hintStyle?: DesignCatalogHintStyle },
): DesignTemplateMcpLookupResult {
  const detail = catalog.template(id);
  if (!detail) return { kind: 'not_found' };
  const { dir: _dir, readme, ...rest } = detail;
  const compactReadme = readme
    ? truncateAtBoundary(readme, MAX_MCP_README_CHARS, '\n… (truncated; pass referencePath="README.md" for full README)')
    : null;
  const safeTemplate: Omit<DesignTemplateDetail, 'dir'> = {
    ...rest,
    readme: compactReadme,
  };
  const files = catalog.templateFiles(id) ?? detail.files.map(p => ({ path: p, size: 0 }));
  const hintStyle: DesignCatalogHintStyle = opts?.hintStyle ?? 'kernel';
  const createCall = hintStyle === 'phase1'
    ? 'openmotion_design_project(action="create", ...)'
    : 'opendesign_project_write(studio="design", action="create", ...)';
  const hint =
    `Pass templateId="${detail.id}" to ${createCall} `
    + `to copy all template files server-side without reading raw HTML. `
    + `Pass referencePath="<file>" only when you need to inspect a specific file.`;
  if (referencePath !== undefined) {
    const cleanRef = referencePath.trim().replace(/^\.\//, '');
    const referenceContent = catalog.templateReference(id, cleanRef);
    if (referenceContent === null) {
      return { kind: 'reference_not_found', referencePath: cleanRef || referencePath };
    }
    return {
      kind: 'ok',
      payload: {
        template: safeTemplate,
        entry: detail.entry,
        files,
        hint,
        referencePath: cleanRef,
        referenceContent,
      },
    };
  }
  return {
    kind: 'ok',
    payload: {
      template: safeTemplate,
      entry: detail.entry,
      files,
      hint,
    },
  };
}

export type DesignSystemMcpLookupResult =
  | { kind: 'not_found' }
  | { kind: 'reference_not_found'; referencePath: string }
  | {
      kind: 'ok';
      payload: {
        system: DesignSystemMcpSummary;
        id?: string;
        referencePath?: 'DESIGN.md' | 'tokens.css';
        content?: string;
      };
    };

/**
 * Build a compact MCP response for a Design System lookup.
 * Omits raw `tokensCss` and full `DESIGN.md` by default; serves `"DESIGN.md"` or `"tokens.css"`
 * only when `referencePath` is explicitly requested.
 */
export function buildDesignSystemMcpDetail(
  catalog: DesignCatalog,
  id: string,
  referencePath?: string,
  opts?: { hintStyle?: DesignCatalogHintStyle },
): DesignSystemMcpLookupResult {
  const detail = catalog.system(id);
  if (!detail) return { kind: 'not_found' };
  const system = buildDesignSystemMcpSummary(detail, opts);
  if (referencePath !== undefined) {
    const ref = catalog.systemReference(id, referencePath);
    if (!ref) return { kind: 'reference_not_found', referencePath };
    return {
      kind: 'ok',
      payload: {
        id: detail.id,
        referencePath: ref.path,
        content: ref.content,
        system,
      },
    };
  }
  return {
    kind: 'ok',
    payload: { system },
  };
}

export function designCatalog(root = designLibraryRoot): DesignCatalog {
  const key = path.resolve(root);
  let catalog = catalogs.get(key);
  if (!catalog) catalogs.set(key, catalog = createCatalog(key));
  return catalog;
}

/** Drop cached catalogue reads (tests and library maintenance scripts). */
export function resetDesignCatalogCache() {
  catalogs.clear();
  zhMentionsCache = undefined;
}

export type { DesignScenarioId };
