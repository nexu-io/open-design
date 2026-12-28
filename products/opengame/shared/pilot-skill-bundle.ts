/**
 * Pure, strict-TS builder for the OpenDesign 2.0 cloud Pilot Skill Package (L1 + Cloud L2 + 8 Tier-1 `skills-v2/`).
 *
 * Shared as a single source of truth between:
 * - Runtime atomic delivery (`src/services/pilot-skill-bundle-store.ts`, OPEND-6926)
 * - Prism publishing for eval A/B & emergency hotfix overrides (`scripts/upload-cloud-skills.ts`, OPEND-6188)
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildPilotInstructions } from '../gateway/cloud/pilot/instructions.ts';

export const DEFAULT_RESOURCE_ID = '01306d95-1eac-45cd-a2f4-35759cd20c0d';
export const CLOUD_SKILLS = [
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
export const DEFAULT_SKILLS_ROOT = path.resolve(import.meta.dirname, '../skills-v2');
/** The resource's single content locale (the OpenGame Prism workspace's default). */
export const SKILL_PACKAGE_LOCALE = 'en-US';

export type SkillFile = { path: string; content: string; sha256: string; size: number };
export type CloudSkill = { name: string; description: string; files: SkillFile[] };
export type SkillInstructions = { content: string; sha256: string; size: number };
/**
 * The canonical inline SkillPackage shape consumed identically by Pilot's atomic
 * validator for both Prism publications and authenticated MCP-bundled packages.
 */
export type SkillPackage = {
  instructions?: SkillInstructions;
  skills: CloudSkill[];
};

export type SerializedSkillPackage = {
  readonly skillPackage: SkillPackage;
  readonly payloadJson: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly skillCount: number;
  readonly fileCount: number;
};

export const SKILL_PACKAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['skills'],
  properties: {
    instructions: {
      type: 'object',
      title: 'Instructions',
      description: 'Generalized System Prompt layers (<business_instructions> and <host_environment>) for Pilot sessions.',
      additionalProperties: false,
      required: ['content', 'sha256', 'size'],
      properties: {
        content: { type: 'string', title: 'Content', default: '', description: 'Exact UTF-8 text of the session instructions.' },
        sha256: { type: 'string', title: 'SHA-256', pattern: '^[0-9a-f]{64}$', default: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', description: 'SHA-256 of the UTF-8 bytes of content.' },
        size: { type: 'integer', title: 'Size', minimum: 0, default: 0, description: 'UTF-8 byte length of content.' },
      },
    },
    skills: {
      type: 'array',
      title: 'Skills',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'description', 'files'],
        properties: {
          name: { type: 'string', title: 'Name', pattern: '^[a-z0-9][a-z0-9-]*$', description: 'Skill directory name; matches the name in SKILL.md.' },
          description: { type: 'string', title: 'Description', minLength: 1, description: 'The description from SKILL.md front matter.' },
          files: {
            type: 'array',
            title: 'Files',
            minItems: 1,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['path', 'content', 'sha256', 'size'],
              properties: {
                path: { type: 'string', title: 'Path', pattern: '^[a-z0-9][a-z0-9-]*/[^\\\\]+$', description: 'Path relative to the Skills root, starting with the Skill name.' },
                content: { type: 'string', title: 'Content', description: 'Exact UTF-8 text of the file.' },
                sha256: { type: 'string', title: 'SHA-256', pattern: '^[0-9a-f]{64}$', description: 'SHA-256 of the UTF-8 bytes of content.' },
                size: { type: 'integer', title: 'Size', minimum: 0, description: 'UTF-8 byte length of content.' },
              },
            },
          },
        },
      },
    },
  },
} as const;

/** Read one key from SKILL.md front matter: plain, quoted or block scalar (`>-`, `|`) values. */
export function frontMatterValue(content: string, key: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  assert(header !== undefined, 'SKILL.md has no front matter');
  const lines = header.split(/\r?\n/);
  const index = lines.findIndex(line => line.startsWith(key + ':'));
  if (index < 0) return '';
  const value = lines[index]!.slice(key.length + 1).trim();
  if (/^[>|][-+]?$/.test(value)) {
    const block: string[] = [];
    for (const line of lines.slice(index + 1)) {
      if (line.trim() && !/^\s/.test(line)) break;
      block.push(line.trim());
    }
    return block.join(value.startsWith('|') ? '\n' : ' ').trim();
  }
  return value.replace(/^(['"])(.*)\1$/, '$2');
}

/** Return all non-hidden regular files in stable order, rejecting symlinks in the package. */
async function listFiles(directory: string, prefix: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not packaged: ${relative}`);
    if (entry.isDirectory()) result.push(...await listFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
    else throw new Error(`Unsupported file type: ${relative}`);
  }
  return result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Encodes UTF-8 session instructions with exact byte size and lowercase hex SHA-256 for Pilot validation. */
export function buildSkillInstructions(content: string = buildPilotInstructions()): SkillInstructions {
  const bytes = Buffer.from(content, 'utf8');
  return {
    content,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.byteLength,
  };
}

export type BuildSkillPackageOptions = {
  /** Optional per-skill SKILL.md entry path overrides for fixtures. */
  entryFiles?: Readonly<Record<string, string>>;
  /** Session instructions to bundle; defaults to `buildPilotInstructions()`. Pass `null` to omit `instructions`. */
  instructions?: string | null;
};

/** Build the canonical OpenDesign 2.0 SkillPackage from `skills-v2/` and generalized instructions. */
export async function buildSkillPackage(
  skillsRoot: string = DEFAULT_SKILLS_ROOT,
  names: readonly string[] = CLOUD_SKILLS,
  options: BuildSkillPackageOptions = {},
): Promise<SkillPackage> {
  const entryFiles = options.entryFiles ?? {};
  const instructionsText = options.instructions === undefined ? buildPilotInstructions() : options.instructions;
  const skills: CloudSkill[] = [];
  for (const directory of names) {
    const entryPath = path.posix.join(directory, 'SKILL.md');
    const entryFile = entryFiles[directory] ?? path.join(skillsRoot, entryPath);
    const skillText = await readFile(entryFile, 'utf8');
    const name = frontMatterValue(skillText, 'name');
    const description = frontMatterValue(skillText, 'description');
    assert.equal(name, directory, `Skill name must match its directory: ${directory}`);
    assert(description, `Skill has no description: ${directory}`);
    const files: SkillFile[] = [];
    for (const relative of await listFiles(path.join(skillsRoot, directory), directory)) {
      const bytes = await readFile(relative === entryPath ? entryFile : path.join(skillsRoot, relative));
      let content: string;
      try {
        content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        throw new Error(`Only UTF-8 text files are packaged: ${relative}`);
      }
      files.push({
        path: relative,
        content,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        size: bytes.byteLength,
      });
    }
    skills.push({ name, description, files });
  }
  return instructionsText !== null
    ? { instructions: buildSkillInstructions(instructionsText), skills }
    : { skills };
}

export function packageDigest(skillPackage: SkillPackage): string {
  return 'sha256:' + createHash('sha256').update(JSON.stringify(skillPackage), 'utf8').digest('hex');
}

/** Deterministically serialize a `SkillPackage` and compute the exact SHA-256 of its UTF-8 wire bytes. */
export function serializeSkillPackage(skillPackage: SkillPackage): SerializedSkillPackage {
  const payloadJson = JSON.stringify(skillPackage);
  const bytes = Buffer.from(payloadJson, 'utf8');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const fileCount = skillPackage.skills.reduce((sum, skill) => sum + skill.files.length, 0);
  return {
    skillPackage,
    payloadJson,
    sha256,
    byteLength: bytes.byteLength,
    skillCount: skillPackage.skills.length,
    fileCount,
  };
}
