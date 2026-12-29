// Deterministic CI validator and Prism-package preflight for skills-v2/ and Pilot generalized System Prompt (L1+L2).
// Run from repo root: node --experimental-strip-types scripts/check-skills-v2.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  buildBusinessInstructions,
  buildCloudHostEnvironment,
  buildPilotInstructions,
  PILOT_INSTRUCTIONS_MAX_BYTES,
} from '../gateway/cloud/pilot/instructions.ts';
import {
  buildSkillPackage,
  CLOUD_SKILLS,
  frontMatterValue,
  SKILL_PACKAGE_SCHEMA,
} from './upload-cloud-skills.ts';

export const EXPECTED_SKILLS_V2 = [
  'brand',
  'game',
  'media',
  'poster',
  'ppt',
  'prototype',
  'publish',
  'tv',
  'video',
] as const;

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const PRISM_PATH_RE = /^[a-z0-9][a-z0-9-]*\/[^\\]+$/;
const MAX_L3_DESCRIPTION_CHARS = 450;

export const FORBIDDEN_SKILL_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'legacy openmotion_* tool', regex: /\bopenmotion_(?:[a-z0-9_]+\b|\*)/gi },
  { label: 'hardcoded opendesign_* tool', regex: /\bopendesign_(?:[a-z0-9_]+\b|\*)/gi },
  { label: 'legacy tv_* tool', regex: /\btv_(?:[a-z0-9_]+\b|\*)/gi },
  { label: 'legacy opentv_* tool', regex: /\bopentv_(?:[a-z0-9_]+\b|\*)/gi },
  { label: 'legacy openmotion:// URI', regex: /openmotion:\/\//gi },
  { label: 'legacy opendesign:// URI', regex: /opendesign:\/\//gi },
  { label: 'legacy opentv:// URI', regex: /opentv:\/\//gi },
  { label: 'Pilot internal tool name', regex: /\b(?:generate_media|list_media_models|read_skill|list_skills)\b/g },
  { label: 'host browser tool name', regex: /\b(?:ego-browser|agent-browser)\b/gi },
  { label: 'host API route leak', regex: /\bmotion-api\b/gi },
  { label: 'local loopback URL', regex: /\b(?:127\.0\.0\.1|localhost:\d+)\b/gi },
  { label: 'local env/secret leak', regex: /\b(?:(?:APP|MOTION|OPENMOTION|OPENDESIGN)_[A-Z0-9_]+|secrets\.json|forge\.py)\b/g },
  {
    label: 'legacy skill name',
    regex: /\bopenmotion-(?:game|design|video|media|director|template-to-video|recreate)\b/gi,
  },
  { label: 'legacy od CLI command', regex: /\bod\s+(?:brand|design|game)\b/g },
  { label: 'local device script leak', regex: /\b(?:game_model_tools\.py|local_3d_generate\.py|forge_workers)\b/g },
  {
    label: 'broken replacement placeholder',
    regex: /<(?:host-served-asset-url|host-served-path|same-origin-download-url|runtimeRoot|runtime|local-origin|hyperframesCli|existing-locked-runtime|absolute-path-to-[a-z0-9-]+)>/gi,
  },
  {
    label: 'garbled tool-replacement literal',
    regex: /"OpenMotion MCP tools"|"Node"\s+"OpenMotion|\{"tool"\s*:|the local preview host,\s*the local preview host|\bmedia use discovery\b|\bassets use generation\b|your available MCP read-only tools/gi,
  },
  {
    label: 'broken pseudo-tool-call artifact',
    regex: /\b(?!function |return |await |new |const |let |var )[a-z]{2,}(?: [a-z]{2,}){1,3}\(\s*(?:\{|(?:action|studio|target|verifier|projectId|playableAd|orientation|modality|status)\s*[:=]|id\s*[,)]|"(?:ready|building|draft)")/g,
  },
  { label: 'local home dotfile/cache path', regex: /~\/\.[a-z0-9_-]+/gi },
  { label: 'local runtime env var or install manifest', regex: /\b(?:OD_NODE_BIN|OD_BIN|openmotion-install\.json)\b/g },
  {
    label: 'local repo/runtime script path',
    regex: /\b(?:scripts\/)?(?:prepare-font\.ts|font-specimen\.ts|lint-project\.mjs|audit-original-remake\.mjs|game-glb-inspect\.mjs|npm-runtime\.mjs|hyperframes\.mjs)\b/gi,
  },
  {
    label: 'host-specific/desktop tool or MCP protocol leak',
    regex: /\bcodex:[a-z0-9_-]+|\btools\s+live-artifacts\b|\bMCP\s+resources\/(?:read|list)\b|`resources\/(?:read|list)`/gi,
  },
  {
    label: 'disabled cloud action or desktop-only parameter',
    regex: /\baction\s*[:=]\s*["'](?:open_in|inspect|web_publish|transcript)["']|\b(?:sourcePath|caption_add)\b/g,
  },
  { label: 'read-only sandbox contradiction', regex: /\bread-only`?\s+sandbox(?:es)?\b/gi },
  { label: 'deprecated host form tag', regex: /<\/?question-form\b/gi },
  {
    label: 'competitor or repo-internal asset/code leak',
    regex: /\bChatCut\b|\btemplates\/(?:game-kits|games)\/|\bapps\/daemon\/src\/|\bshared\/(?:game-contract|onboarding-templates|game-sdk\/)|\bpackages\/opengame-sdk\b|\b(?:buildPlatformPackage|buildChannelExportPackage|markDeliverable)\b/g,
  },
  {
    label: 'stale cloud-incompatible MCP/tool token',
    regex: /\bwrite_files\b|\bOpenMotion MCP\b|\bpreview annotation management\b|\bdesign file editing\b|\bdesign project management\b|\bproject file (?:writing|reading)\b|\bsection\s*=\s*["']start["']|\bthe\s+the\b/gi,
  },
];

const L1_L2_FORBIDDEN_LABELS = new Set<string>([
  'legacy openmotion_* tool',
  'legacy tv_* tool',
  'legacy opentv_* tool',
  'legacy openmotion:// URI',
  'legacy opendesign:// URI',
  'legacy opentv:// URI',
  'host browser tool name',
  'host API route leak',
  'local loopback URL',
  'local env/secret leak',
  'legacy skill name',
  'legacy od CLI command',
  'local device script leak',
  'broken replacement placeholder',
  'garbled tool-replacement literal',
  'local home dotfile/cache path',
  'local runtime env var or install manifest',
  'local repo/runtime script path',
  'host-specific/desktop tool or MCP protocol leak',
  'read-only sandbox contradiction',
  'deprecated host form tag',
  'competitor or repo-internal asset/code leak',
]);

type OpenFence = { char: '`' | '~'; len: number; line: number };

function scanNonFencedLines(
  content: string,
  onLine: (line: string, lineNo: number) => void,
): OpenFence | null {
  const lines = content.split(/\r?\n/);
  let openFence: OpenFence | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    if (!openFence) {
      const fenceMatch = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceMatch && (fenceMatch[1][0] === '~' || !fenceMatch[2].includes('`'))) {
        openFence = { char: fenceMatch[1][0] as '`' | '~', len: fenceMatch[1].length, line: lineNo };
        continue;
      }
      onLine(line, lineNo);
    } else {
      const closeMatch = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closeMatch && closeMatch[1][0] === openFence.char && closeMatch[1].length >= openFence.len) {
        openFence = null;
      }
    }
  }
  return openFence;
}

type BacktickRun = { start: number; len: number };

function findBacktickRuns(line: string): BacktickRun[] {
  const runs: BacktickRun[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '`') {
      let end = i;
      while (end < line.length && line[end] === '`') end += 1;
      runs.push({ start: i, len: end - i });
      i = end - 1;
    }
  }
  return runs;
}

function isEscapedAt(line: string, idx: number): boolean {
  let slashes = 0;
  for (let p = idx - 1; p >= 0 && line[p] === '\\'; p -= 1) slashes += 1;
  return slashes % 2 === 1;
}

/**
 * CommonMark-aware fenced code block and inline backtick balance checker.
 * Validates matching backtick run lengths (so `` `` `code` `` `` is valid) and unclosed fences at EOF.
 */
export function checkMarkdownBackticks(content: string): string[] {
  const errors: string[] = [];
  const openFence = scanNonFencedLines(content, (line, lineNo) => {
    const runs = findBacktickRuns(line);
    if (runs.length === 0) return;

    let i = 0;
    while (i < runs.length) {
      const run = runs[i];
      if (isEscapedAt(line, run.start)) {
        i += 1;
        continue;
      }
      // Find matching closing run of identical length on this line (CommonMark §6.1).
      let closeIdx = -1;
      for (let j = i + 1; j < runs.length; j += 1) {
        if (runs[j].len === run.len) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx >= 0) {
        i = closeIdx + 1;
        continue;
      }
      // Allow inline prose references to a literal triple-backtick fence tag (e.g. `fenced ```opendesign-choice-card JSON block`).
      const afterRun = line.slice(run.start + run.len);
      const beforeRun = run.start === 0 ? '' : line[run.start - 1];
      if (
        run.len === 3
        && (run.start === 0 || /\s/.test(beforeRun))
        && /^[a-z][a-z0-9_-]*(?:\s|$)/i.test(afterRun)
      ) {
        i += 1;
        continue;
      }
      errors.push(`line ${lineNo}: unbalanced inline backtick span (unclosed ${'`'.repeat(run.len)})`);
      break;
    }
  });
  if (openFence) {
    errors.push(`line ${openFence.line}: unclosed fenced code block (${openFence.char.repeat(openFence.len)})`);
  }
  return errors;
}

/**
 * Validates backticked `references/<file>.md` paths outside fenced code blocks against `skillFileSet`.
 */
export function checkInlineReferencePaths(
  content: string,
  skillFileSet: ReadonlySet<string>,
): string[] {
  const errors: string[] = [];
  const inlineRefRe = /`(references\/[A-Za-z0-9._/-]+\.md)(?:#[^`]+)?`/g;
  scanNonFencedLines(content, (line, lineNo) => {
    inlineRefRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = inlineRefRe.exec(line)) !== null) {
      const refPath = path.posix.normalize(m[1]);
      if (!skillFileSet.has(refPath)) {
        errors.push(`line ${lineNo}: broken inline reference path \`${refPath}\``);
      }
    }
  });
  return errors;
}

/** GitHub-compatible markdown heading slugifier (matching github-slugger). */
export function slugifyMarkdownHeading(headingText: string): string {
  const codeSpans: string[] = [];
  const protectedText = mapInlineCodeSpans(headingText, inner => {
    const normalized =
      inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && /[^ ]/.test(inner)
        ? inner.slice(1, -1)
        : inner;
    const idx = codeSpans.length;
    codeSpans.push(normalized);
    return `\uE000CODE${idx}\uE001`;
  });
  const plain = protectedText
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(?:\*\*|__|~~|\*)/g, '')
    .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1$2')
    .replace(/\uE000CODE(\d+)\uE001/g, (_, idx) => codeSpans[Number(idx)])
    .trim()
    .toLowerCase();
  return plain
    .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

/** Extracts all GitHub-style heading anchors from a markdown document (ignoring fenced code blocks). */
export function extractMarkdownAnchors(content: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  scanNonFencedLines(content, line => {
    const headingMatch = /^[ \t]{0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (!headingMatch) return;
    const base = slugifyMarkdownHeading(headingMatch[1]);
    if (!base) return;
    const seen = counts.get(base) ?? 0;
    let slug = seen === 0 ? base : `${base}-${seen}`;
    let nextCount = seen + 1;
    while (anchors.has(slug)) {
      slug = `${base}-${nextCount}`;
      nextCount += 1;
    }
    counts.set(base, nextCount);
    anchors.add(slug);
  });
  return anchors;
}

function mapInlineCodeSpans(
  line: string,
  onCode: (inner: string, raw: string) => string,
): string {
  const runs = findBacktickRuns(line);
  if (runs.length === 0) return line;
  let out = '';
  let cursor = 0;
  let i = 0;
  while (i < runs.length) {
    const run = runs[i];
    if (isEscapedAt(line, run.start)) {
      i += 1;
      continue;
    }
    let closeIdx = -1;
    for (let j = i + 1; j < runs.length; j += 1) {
      if (runs[j].len === run.len) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx >= 0) {
      out += line.slice(cursor, run.start);
      const innerStart = run.start + run.len;
      const innerEnd = runs[closeIdx].start;
      const spanEnd = innerEnd + runs[closeIdx].len;
      out += onCode(line.slice(innerStart, innerEnd), line.slice(run.start, spanEnd));
      cursor = spanEnd;
      i = closeIdx + 1;
    } else {
      i += 1;
    }
  }
  out += line.slice(cursor);
  return out;
}

function stripInlineCodeSpans(line: string): string {
  return mapInlineCodeSpans(line, (_, raw) => ' '.repeat(raw.length));
}

/**
 * Validates same-file and cross-file markdown `#anchor` link fragments across `filesByPath`
 * (keys are normalized POSIX paths such as `video/references/workflow-recreate.md`).
 */
export function checkMarkdownAnchors(filesByPath: ReadonlyMap<string, string>): string[] {
  const anchorsByPath = new Map<string, Set<string>>();
  for (const [filePath, content] of filesByPath) {
    anchorsByPath.set(filePath, extractMarkdownAnchors(content));
  }

  const errors: string[] = [];
  const anchorLinkRe = /(!?)\[[^\]]*\]\(([^)]+)\)/g;

  for (const [filePath, content] of filesByPath) {
    scanNonFencedLines(content, (line, lineNo) => {
      const cleaned = stripInlineCodeSpans(line);
      anchorLinkRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = anchorLinkRe.exec(cleaned)) !== null) {
        if (m[1] === '!') continue;
        const rawHref = m[2].trim().split(/\s+/)[0].replace(/^<|>$/g, '');
        if (/^(?:https?:|mailto:)/i.test(rawHref)) continue;
        const hashIdx = rawHref.indexOf('#');
        if (hashIdx < 0) continue;
        const filePart = rawHref.slice(0, hashIdx);
        const rawFragment = rawHref.slice(hashIdx + 1);
        if (!rawFragment) continue;
        let decodedFragment = rawFragment;
        try {
          decodedFragment = decodeURIComponent(rawFragment);
        } catch {
          decodedFragment = rawFragment;
        }
        const fragment = decodedFragment.toLowerCase();
        const targetPath = filePart === ''
          ? filePath
          : path.posix.normalize(path.posix.join(path.posix.dirname(filePath), filePart));
        const targetAnchors = anchorsByPath.get(targetPath);
        if (!targetAnchors) continue;
        if (!targetAnchors.has(fragment)) {
          errors.push(
            `${filePath} (line ${lineNo}): broken anchor -> ${rawHref} (heading #${fragment} not found in ${targetPath})`,
          );
        }
      }
    });
  }

  return errors;
}

type JsonSchemaNode = {
  type?: 'object' | 'array' | 'string' | 'integer';
  additionalProperties?: boolean;
  required?: readonly string[];
  properties?: Readonly<Record<string, JsonSchemaNode>>;
  items?: JsonSchemaNode;
  minItems?: number;
  minLength?: number;
  minimum?: number;
  pattern?: string;
};

/** Validates a value against a strict JSON Schema subset matching Prism's `SKILL_PACKAGE_SCHEMA`. */
export function validatePrismSchema(
  value: unknown,
  schema: JsonSchemaNode,
  jsonPath = '$',
): string[] {
  const errors: string[] = [];
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return [`${jsonPath}: expected object`];
    }
    const obj = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    for (const req of schema.required ?? []) {
      if (!Object.hasOwn(obj, req) || obj[req] === undefined) {
        errors.push(`${jsonPath}: missing required property "${req}"`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (!Object.hasOwn(props, key)) {
          errors.push(`${jsonPath}: unexpected property "${key}"`);
        }
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (Object.hasOwn(obj, key) && obj[key] !== undefined) {
        errors.push(...validatePrismSchema(obj[key], propSchema, `${jsonPath}.${key}`));
      }
    }
    return errors;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${jsonPath}: expected array`];
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${jsonPath}: array length ${value.length} < minItems ${schema.minItems}`);
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        errors.push(...validatePrismSchema(value[i], schema.items, `${jsonPath}[${i}]`));
      }
    }
    return errors;
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') return [`${jsonPath}: expected string`];
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${jsonPath}: string length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${jsonPath}: string does not match pattern ${schema.pattern}`);
    }
    return errors;
  }
  if (schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return [`${jsonPath}: expected integer`];
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${jsonPath}: integer ${value} < minimum ${schema.minimum}`);
    }
    return errors;
  }
  return errors;
}

function validateSkillFrontmatterYaml(content: string, skill: string, errors: string[]): void {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  if (!frontmatter) {
    errors.push(`${skill}/SKILL.md: missing YAML front matter`);
    return;
  }
  for (const rawLine of frontmatter.split(/\r?\n/)) {
    if (!rawLine.trim() || /^\s/.test(rawLine)) continue;
    const field = rawLine.match(/^([A-Za-z_][\w-]*):(?: (.*))?$/);
    if (!field) {
      errors.push(`${skill}/SKILL.md: front matter line is not a YAML key: ${rawLine}`);
      continue;
    }
    const value = (field[2] ?? '').trim();
    if (!value || /^[>|][+-]?$/.test(value) || /^'[^']*'$|^"(?:[^"\\]|\\.)*"$/.test(value)) continue;
    if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) || /: | #|:$/.test(value)) {
      errors.push(`${skill}/SKILL.md: front matter "${field[1]}" is not a valid plain YAML value; use quotes or >-`);
    }
  }
}

async function walkMarkdown(dir: string, relBase = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await walkMarkdown(full, rel));
    } else if (entry.isFile()) {
      assert(entry.name.endsWith('.md'), `Non-markdown file in skills-v2: ${rel}`);
      out.push(rel);
    }
  }
  return out;
}

const LINK_RE = /\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)/g;

export async function checkSkillsV2(options: { quiet?: boolean } = {}): Promise<void> {
  const root = path.resolve(import.meta.dirname, '..');
  const skillsRoot = path.join(root, 'skills-v2');

  assert.deepEqual(
    [...CLOUD_SKILLS],
    [...EXPECTED_SKILLS_V2],
    `CLOUD_SKILLS in upload-cloud-skills.ts must match EXPECTED_SKILLS_V2 (${EXPECTED_SKILLS_V2.join(', ')})`,
  );

  // Ensure the retired Pilot-only game-skill.md override does not reappear.
  let legacyOverrideExists = false;
  try {
    await access(path.join(root, 'gateway/cloud/pilot/game-skill.md'));
    legacyOverrideExists = true;
  } catch {
    legacyOverrideExists = false;
  }
  assert.equal(legacyOverrideExists, false, 'Retired gateway/cloud/pilot/game-skill.md must not exist; package skills-v2/game/SKILL.md directly');

  const dirs = (await readdir(skillsRoot, { withFileTypes: true }))
    .filter(e => e.isDirectory() && !e.name.startsWith('.'))
    .map(e => e.name)
    .sort();

  assert.deepEqual(
    dirs,
    [...EXPECTED_SKILLS_V2].sort(),
    `Expected exact ${EXPECTED_SKILLS_V2.length} core skills (${EXPECTED_SKILLS_V2.join(', ')}), got: ${dirs.join(', ')}`,
  );

  const errors: string[] = [];
  const allSkillFiles = new Map<string, string>();
  let totalFiles = 0;
  let l3CatalogBytes = 0;

  for (const skillName of dirs) {
    assert(SKILL_NAME_RE.test(skillName), `Invalid skill directory name: ${skillName}`);
    const skillDir = path.join(skillsRoot, skillName);
    const relFiles = await walkMarkdown(skillDir);
    if (!relFiles.includes('SKILL.md')) {
      errors.push(`${skillName}: missing SKILL.md`);
      continue;
    }

    const skillMd = await readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
    validateSkillFrontmatterYaml(skillMd, skillName, errors);
    const fmName = frontMatterValue(skillMd, 'name');
    const fmDesc = frontMatterValue(skillMd, 'description');
    if (fmName !== skillName) {
      errors.push(`${skillName}/SKILL.md: front matter name "${fmName}" !== "${skillName}"`);
    }
    if (!fmDesc) {
      errors.push(`${skillName}/SKILL.md: empty front matter description`);
    } else if (fmDesc.length > MAX_L3_DESCRIPTION_CHARS) {
      errors.push(`${skillName}/SKILL.md: description ${fmDesc.length} chars > ${MAX_L3_DESCRIPTION_CHARS}`);
    }
    l3CatalogBytes += Buffer.byteLength(`  <skill name="${skillName}" path="${skillName}/SKILL.md">${fmDesc}</skill>\n`, 'utf8');

    const skillFileSet = new Set(relFiles);
    const referencedFromEntry = new Set<string>();

    for (const rel of relFiles) {
      totalFiles++;
      const fullPath = path.join(skillDir, rel);
      const content = await readFile(fullPath, 'utf8');
      const prismPath = `${skillName}/${rel}`;
      allSkillFiles.set(prismPath, content);
      if (!PRISM_PATH_RE.test(prismPath)) {
        errors.push(`${prismPath}: fails Prism path regex`);
      }

      for (const { label, regex } of FORBIDDEN_SKILL_PATTERNS) {
        regex.lastIndex = 0;
        const matches = content.match(regex);
        if (matches && matches.length > 0) {
          const uniq = [...new Set(matches)].slice(0, 5).join(', ');
          errors.push(`${prismPath}: contains forbidden ${label}: ${uniq}`);
        }
      }

      for (const backtickErr of checkMarkdownBackticks(content)) {
        errors.push(`${prismPath}: ${backtickErr}`);
      }
      for (const inlineRefErr of checkInlineReferencePaths(content, skillFileSet)) {
        errors.push(`${prismPath}: ${inlineRefErr}`);
      }

      LINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = LINK_RE.exec(content)) !== null) {
        const href = m[1].trim();
        if (/^(?:https?:|mailto:|#)/i.test(href)) continue;
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), href));
        if (rel === 'SKILL.md') referencedFromEntry.add(resolved);
        const absTarget = path.resolve(path.dirname(fullPath), href);
        const relToSkillsRoot = path.relative(skillsRoot, absTarget).split(path.sep).join('/');
        const relToSkill = path.relative(skillDir, absTarget).split(path.sep).join('/');
        if (!relToSkill.startsWith('..')) {
          if (!skillFileSet.has(relToSkill)) {
            errors.push(`${prismPath}: broken link -> ${href} (resolved ${relToSkill})`);
          }
        } else {
          try {
            await readFile(path.join(skillsRoot, relToSkillsRoot), 'utf8');
          } catch {
            errors.push(`${prismPath}: broken cross-skill link -> ${href}`);
          }
        }
      }
    }

    for (const rel of relFiles) {
      if (rel === 'SKILL.md' || rel === 'PROVENANCE.md') continue;
      if (!referencedFromEntry.has(rel)) {
        errors.push(`${skillName}/${rel}: orphan reference file not linked from ${skillName}/SKILL.md`);
      }
    }
  }

  for (const anchorErr of checkMarkdownAnchors(allSkillFiles)) {
    errors.push(anchorErr);
  }

  // Validate L1 (<business_instructions>) and Cloud L2 (<host_environment>) contracts.
  const l1 = buildBusinessInstructions();
  const l2 = buildCloudHostEnvironment();
  const fullInstructions = buildPilotInstructions();
  if (!l1.startsWith('<business_instructions>\n') || !l1.endsWith('\n</business_instructions>')) {
    errors.push('gateway/cloud/pilot/instructions.ts: L1 must be wrapped in <business_instructions>...</business_instructions>');
  }
  if (!l2.startsWith('<host_environment>\n') || !l2.endsWith('\n</host_environment>')) {
    errors.push('gateway/cloud/pilot/instructions.ts: L2 must be wrapped in <host_environment>...</host_environment>');
  }
  if (fullInstructions !== `${l1}\n\n${l2}`) {
    errors.push('gateway/cloud/pilot/instructions.ts: buildPilotInstructions() must join L1 and L2 with a blank line');
  }
  const instructionsBytes = Buffer.byteLength(fullInstructions, 'utf8');
  if (instructionsBytes > PILOT_INSTRUCTIONS_MAX_BYTES) {
    errors.push(`gateway/cloud/pilot/instructions.ts: instructions size ${instructionsBytes} > ${PILOT_INSTRUCTIONS_MAX_BYTES}`);
  }
  const legacyPilotMediaMatches = fullInstructions.match(/\b(?:generate_media|list_media_models)\b/g);
  if (legacyPilotMediaMatches?.length) {
    errors.push(`gateway/cloud/pilot/instructions.ts: contains retired Pilot media tool names: ${[...new Set(legacyPilotMediaMatches)].join(', ')}`);
  }
  for (const { label, regex } of FORBIDDEN_SKILL_PATTERNS) {
    if (!L1_L2_FORBIDDEN_LABELS.has(label)) continue;
    regex.lastIndex = 0;
    const matches = fullInstructions.match(regex);
    if (matches && matches.length > 0) {
      const uniq = [...new Set(matches)].slice(0, 5).join(', ');
      errors.push(`gateway/cloud/pilot/instructions.ts: contains forbidden ${label}: ${uniq}`);
    }
  }
  for (const backtickErr of checkMarkdownBackticks(fullInstructions)) {
    errors.push(`gateway/cloud/pilot/instructions.ts: ${backtickErr}`);
  }
  if (/Do not make 3D models or video/i.test(fullInstructions)) {
    errors.push('gateway/cloud/pilot/instructions.ts: still contains outdated 3D/video ban');
  }

  // Validate real `buildSkillPackage` output (and Prism empty-version initialization) against `SKILL_PACKAGE_SCHEMA`.
  const skillPackage = await buildSkillPackage(skillsRoot, CLOUD_SKILLS);
  for (const schemaErr of validatePrismSchema(skillPackage, SKILL_PACKAGE_SCHEMA)) {
    errors.push(`SKILL_PACKAGE_SCHEMA(full package): ${schemaErr}`);
  }
  for (const emptyErr of validatePrismSchema({ skills: [] }, SKILL_PACKAGE_SCHEMA)) {
    errors.push(`SKILL_PACKAGE_SCHEMA(empty version init): ${emptyErr}`);
  }
  const skillOnlyPackage = await buildSkillPackage(skillsRoot, CLOUD_SKILLS, { instructions: null });
  for (const skillOnlyErr of validatePrismSchema(skillOnlyPackage, SKILL_PACKAGE_SCHEMA)) {
    errors.push(`SKILL_PACKAGE_SCHEMA(skill-only package): ${skillOnlyErr}`);
  }

  if (!skillPackage.instructions) {
    errors.push('buildSkillPackage: missing bundled instructions payload');
  } else {
    const expectedSha = createHash('sha256').update(Buffer.from(fullInstructions, 'utf8')).digest('hex');
    if (skillPackage.instructions.content !== fullInstructions) {
      errors.push('buildSkillPackage: instructions.content does not match buildPilotInstructions()');
    }
    if (skillPackage.instructions.size !== instructionsBytes) {
      errors.push(`buildSkillPackage: instructions.size ${skillPackage.instructions.size} !== ${instructionsBytes}`);
    }
    if (skillPackage.instructions.sha256 !== expectedSha) {
      errors.push('buildSkillPackage: instructions.sha256 mismatch');
    }
  }

  if (!options.quiet) {
    const prismJson = JSON.stringify(skillPackage);
    console.log(`Checked ${dirs.length} skills, ${totalFiles} markdown files, and L1+L2 instructions (${instructionsBytes} bytes).`);
    console.log(`L3 <available_skills> XML catalog size: ${l3CatalogBytes} bytes (~${Math.ceil(l3CatalogBytes / 4)} tokens).`);
    console.log(`Full Prism SKILL_PACKAGE_SCHEMA JSON size: ${(Buffer.byteLength(prismJson, 'utf8') / 1024).toFixed(1)} KB.`);
    for (const s of skillPackage.skills) {
      const kb = (s.files.reduce((acc, f) => acc + f.size, 0) / 1024).toFixed(1);
      console.log(`  - ${s.name.padEnd(10)} | ${String(s.files.length).padStart(2)} files | ${kb.padStart(6)} KB | L3 desc ${s.description.length} chars`);
    }
  }

  if (errors.length > 0) {
    if (!options.quiet) {
      console.error(`\nFAILED with ${errors.length} error(s):`);
      for (const err of errors) console.error('  ✗ ' + err);
    }
    throw new Error(`skills-v2 check failed with ${errors.length} error(s):\n${errors.join('\n')}`);
  }
  if (!options.quiet) {
    console.log(`\nPASS: L1+L2 instructions, all ${EXPECTED_SKILLS_V2.length} skills-v2 entries, Tier-3 references, and Prism SKILL_PACKAGE_SCHEMA passed.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  checkSkillsV2().catch(err => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
