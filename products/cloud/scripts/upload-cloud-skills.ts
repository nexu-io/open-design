// Package the OpenDesign 2.0 generalized System Prompt (L1 + Cloud L2) and 9 core Tier-1 Skills (`skills-v2/`)
// for the cloud Pilot Agent and publish them to Prism (OPEND-6188, OpenDesign 2.0 Scheme A).
// The server pins the published version per environment through APP_PILOT_SKILLS_VERSION (with optional
// per-conversation `evalSkillsVersion` A/B overrides).
// Without --publish the script only writes the resource content. With --publish --version it creates that Prism
// Version, stores the content and publishes it to dev/default; production publication stays a reviewed Prism step.
// Run from the repository root: node --experimental-strip-types scripts/upload-cloud-skills.ts [--out FILE]
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  buildSkillInstructions,
  buildSkillPackage,
  CLOUD_SKILLS,
  DEFAULT_RESOURCE_ID,
  DEFAULT_SKILLS_ROOT,
  frontMatterValue,
  packageDigest,
  SKILL_PACKAGE_LOCALE,
  SKILL_PACKAGE_SCHEMA,
  type BuildSkillPackageOptions,
  type CloudSkill,
  type SkillFile,
  type SkillInstructions,
  type SkillPackage,
} from '../shared/pilot-skill-bundle.ts';

export {
  buildSkillInstructions,
  buildSkillPackage,
  CLOUD_SKILLS,
  DEFAULT_RESOURCE_ID,
  DEFAULT_SKILLS_ROOT,
  frontMatterValue,
  packageDigest,
  SKILL_PACKAGE_LOCALE,
  SKILL_PACKAGE_SCHEMA,
  type BuildSkillPackageOptions,
  type CloudSkill,
  type SkillFile,
  type SkillInstructions,
  type SkillPackage,
};
export const USAGE = 'Usage: node --experimental-strip-types scripts/upload-cloud-skills.ts [--out FILE] [--resource-id UUID] [--publish --version SEMVER]';

export function summarize(skillPackage: SkillPackage, resourceId: string, digest: string, out: string): string {
  const lines = [`Prism resource: ${resourceId}`];
  if (skillPackage.instructions) {
    lines.push(`Instructions: ${skillPackage.instructions.size} bytes (sha256:${skillPackage.instructions.sha256.slice(0, 12)})`);
  }
  lines.push('Skills:');
  let files = 0;
  let bytes = 0;
  for (const skill of skillPackage.skills) {
    const size = skill.files.reduce((sum, file) => sum + file.size, 0);
    files += skill.files.length;
    bytes += size;
    lines.push(`  ${skill.name}: ${skill.files.length} files, ${size} bytes`);
  }
  lines.push(`Total: ${files} skill files, ${bytes} skill bytes`, `Content digest: ${digest}`, `Content: ${out}`);
  return lines.join('\n');
}

/** Runs one Prism CLI command and returns its parsed JSON output. */
export type PrismRunner = (args: readonly string[]) => Promise<unknown>;

export const runPrism: PrismRunner = args => new Promise((resolve, reject) => {
  execFile('prism', [...args], { maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) {
      let message = stderr.trim() || error.message;
      try { message = (JSON.parse(stderr) as { error?: { message?: string } }).error?.message ?? message; } catch { /* keep raw text */ }
      reject(new Error(`prism ${args.slice(0, 2).join(' ')} failed: ${message}`));
      return;
    }
    try { resolve(JSON.parse(stdout)); } catch { reject(new Error(`prism ${args.slice(0, 2).join(' ')} returned non-JSON output`)); }
  });
});

export type PublishResult = { resourceId: string; version: string; versionId: string; schemaId: string; publicationId: string; generation: number | null };

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Store `skillPackage` as a new Prism Version of the resource and publish it to dev/default. Fails without writing
 * when the resource has no published Schema equal to SKILL_PACKAGE_SCHEMA. Receipts stay in a private temp directory.
 */
export async function publishSkillPackage(
  skillPackage: SkillPackage,
  options: { resourceId: string; version: string; run?: PrismRunner; pollMs?: number; pollAttempts?: number },
): Promise<PublishResult> {
  const { resourceId, version } = options;
  const run = options.run ?? runPrism;
  assert.match(version, /^\d+\.\d+\.\d+$/, 'Expected --version to be MAJOR.MINOR.PATCH');
  const work = await mkdtemp(path.join(tmpdir(), 'opengame-skills-publish-'));
  let step = 0;
  const query = async (body: Record<string, unknown>) => {
    const file = path.join(work, `query-${++step}.json`);
    await writeFile(file, JSON.stringify(body), { mode: 0o600 });
    return record(await run(['resources', 'query', '--file', file]));
  };
  const write = async (args: string[]) => {
    const receipt = path.join(work, `receipt-${++step}.json`);
    return record(record(await run([...args, '--receipt', receipt])).result);
  };
  const apply = async (body: Record<string, unknown>) => {
    const file = path.join(work, `command-${++step}.json`);
    await writeFile(file, JSON.stringify(body), { mode: 0o600 });
    return write(['resources', 'apply', '--file', file]);
  };
  // Prism answers version queries with a list of version rows.
  const versions = async (body: Record<string, unknown>) => ((await query(body)).items ?? []) as unknown[];
  const versionRevision = async (versionId: string) => {
    const found = record((await versions({ kind: 'version', resourceId, id: versionId })).map(record).find(row => row.id === versionId));
    assert(typeof found.edit_revision === 'number', `Prism did not report the revision of version ${versionId}`);
    return found.edit_revision;
  };
  try {
    let schemaId: string | undefined;
    for (const item of ((await query({ kind: 'schemas', resourceId, limit: 100 })).items ?? []) as unknown[]) {
      const candidate = record(item);
      if (candidate.state !== 'published' || typeof candidate.id !== 'string') continue;
      const schema = record((await query({ kind: 'schema', resourceId, id: candidate.id })).schema);
      if (isDeepStrictEqual(schema.schema_json, SKILL_PACKAGE_SCHEMA)) schemaId = candidate.id;
    }
    if (!schemaId) throw new Error(`Resource ${resourceId} has no published Schema equal to SKILL_PACKAGE_SCHEMA; submit it and have it approved in Prism first.`);

    // A run that stopped after creating the Version resumes it; a released Version is never rewritten.
    const existing = (await versions({ kind: 'versions', resourceId, search: version, limit: 100 })).map(record)
      .find(row => row.semantic_version === version);
    if (existing && existing.state !== 'editing') throw new Error(`Version ${version} is already ${String(existing.state)}; publish a new version number.`);
    const versionId = typeof existing?.id === 'string' ? existing.id : 'ver_' + randomUUID().replaceAll('-', '');
    if (!existing) {
      await write(['resources', 'versions', 'create', resourceId, '--version', version, '--version-id', versionId,
        '--note', `OpenDesign Skills ${packageDigest(skillPackage).slice(0, 19)}`]);
    }
    await apply({
      operation: 'replace-contents', resourceId, type: 'version', versionId, schemaId,
      expectedRevision: await versionRevision(versionId),
      contents: { [SKILL_PACKAGE_LOCALE]: JSON.stringify(skillPackage) },
    });
    const published = await apply({
      operation: 'publish-dev', resourceId, channel: 'default', versionId, expectedRevision: await versionRevision(versionId),
    });
    const publicationId = published.id;
    assert(typeof publicationId === 'string', 'Prism did not return the dev publication');

    for (let attempt = 0; attempt < (options.pollAttempts ?? 30); attempt += 1) {
      const publication = record((await query({ kind: 'publication', resourceId, id: publicationId })).publication);
      if (publication.delivery_status === 'succeeded') {
        return { resourceId, version, versionId, schemaId, publicationId, generation: typeof publication.generation === 'number' ? publication.generation : null };
      }
      if (publication.delivery_status === 'failed') throw new Error(`Dev publication ${publicationId} failed to deliver; inspect it in Prism before retrying.`);
      await sleep(options.pollMs ?? 2000);
    }
    throw new Error(`Dev publication ${publicationId} has not finished delivering; inspect it in Prism.`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function main(argv: string[]): Promise<string> {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    out: { type: 'string' }, 'resource-id': { type: 'string' }, publish: { type: 'boolean' }, version: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return USAGE;
  assert(!values.publish || values.version, 'Expected --version with --publish');
  const resourceId = values['resource-id'] ?? DEFAULT_RESOURCE_ID;
  assert.match(resourceId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'Expected --resource-id to be a UUID');
  const skillPackage = await buildSkillPackage(DEFAULT_SKILLS_ROOT, CLOUD_SKILLS);
  const digest = packageDigest(skillPackage);
  const out = path.resolve(values.out ?? path.join(tmpdir(), `opendesign-cloud-skills-${digest.slice(7, 19)}.json`));
  await writeFile(out, JSON.stringify(skillPackage, null, 2) + '\n');
  const summary = summarize(skillPackage, resourceId, digest, out);
  if (!values.publish) return summary + '\nDry run: nothing was uploaded.';
  const result = await publishSkillPackage(skillPackage, { resourceId, version: values.version! });
  return [summary, `Published version ${result.version} (${result.versionId}) to dev/default: publication ${result.publicationId}, generation ${result.generation ?? 'unknown'}.`,
    `Set APP_PILOT_SKILLS_VERSION=${result.version} for environments that read dev content.`].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    console.log(await main(process.argv.slice(2)));
  } catch (error) {
    console.error((error as Error).message);
    console.error(USAGE);
    process.exitCode = 1;
  }
}
