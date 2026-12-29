import { createHash } from 'node:crypto';
import { Phase1Service } from '../phase1.ts';
import { WorkspaceStore } from '../workspace.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadLibrarySkills, assertSkillIds } from '../shared/library-skill-catalog.ts';
import { TemplateCatalog } from '../prism-templates.ts';
import { recommendationTemplateIds } from '../shared/onboarding-templates.ts';
import { callTool } from '../mcp-tools.ts';
import { buildTemplatePublication } from '../.github/scripts/publish-template-catalog.mjs';
import { loadHostedCatalog, serializeHostedCatalog, restoreHostedCatalog } from '../shared/hosted-template-catalog.ts';

test('repository Skill tools index and read all Skills without polluting templates, galleries or recommendations', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'skill-index-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const catalogRoot = path.join(dir, 'catalog');
  await mkdir(path.join(catalogRoot, 'sample/source'), { recursive: true });
  await writeFile(path.join(catalogRoot, 'catalog.json'), JSON.stringify({ schemaVersion: 1, templateIds: ['sample'], publication: { defaultLocale: 'en', locales: ['en'] } }));
  await writeFile(path.join(catalogRoot, 'sample/template.json'), JSON.stringify({ templateId: 'sample', entry: { templateId: 'sample', original: { templateName: 'Sample' }, files: [] }, locales: { en: {} } }));
  await writeFile(path.join(catalogRoot, 'sample/source/manifest.json'), '{}');
  const catalog = new TemplateCatalog(dir, { source: 'repository', repositoryRoot: catalogRoot });
  const skills = await loadLibrarySkills();
  const skillDirs = (await readdir(path.join(process.cwd(), 'library/skills'), { withFileTypes: true })).filter(entry => entry.isDirectory() && existsSync(path.join(process.cwd(), 'library/skills', entry.name, 'SKILL.md')));
  assert(skills.length > 0);
  assert.equal(skills.length, skillDirs.length);
  const index = await catalog.skillIndex();
  assert.equal(index.total, skills.length);
  const rows = (await readFile(index.indexPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, skills.length);
  assert(rows.every(row => row.kind === 'skill' && row.skillId === row.id && !('instructions' in row)));
  assert.equal(new Set(rows.map(row => row.skillId)).size, rows.length);
  const templateIndex = await catalog.index();
  assert(!(await readFile(templateIndex.indexPath, 'utf8')).includes('"kind":"skill"'));
  assert.equal('skillTotal' in templateIndex, false);
  const id = 'openmotion-design-remix';
  const detail = await catalog.skillDetail(id);
  assert.equal(detail.instructions, await readFile(path.join(detail.localSource as string, 'SKILL.md'), 'utf8'));
  assert(detail.files.includes('SKILL.md'));
  assert.match(JSON.stringify(detail.workflowGuide), /natural_language/);
  assert(!JSON.stringify(detail.workflowGuide).includes('apply_template'));
  await assert.rejects(catalog.detail(id), /openmotion_get_skill/);
  await assert.rejects(catalog.skillDetail('sample'), /openmotion_list_skills/);
  const page = await catalog.page();
  assert(!JSON.stringify(page).includes('"kind":"skill"'));
  assert(skills.every(skill => !recommendationTemplateIds.includes(skill.id as never)));
  await assert.rejects(catalog.get(id), /openmotion_get_skill/);
  await assert.rejects(callTool('motion_apply_template', { templateId: id, expectedRevision: 'a'.repeat(64) }), /Skills are instructions/);
  const service = new Phase1Service(new WorkspaceStore(dir), process.cwd(), {} as any);
  await assert.rejects(service.call('openmotion_create_project', { requestId: 'skill-reject', projectType: 'template', templateId: id, title: 'Skill', requirements: 'Create a film' }), /Skills are instructions/);
  assert.throws(() => assertSkillIds(skills, [id]), /Duplicate/);
});

test('uncarded Skills use frontmatter and hosted publication preserves instructions without local paths', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'skill-hosted-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'library/skills/uncarded/references'), { recursive: true });
  await writeFile(path.join(root, 'library/skills/uncarded/SKILL.md'), '---\nname: Uncarded\ndescription: >-\n  Use this\n  for stories\n---\n# Instructions');
  await writeFile(path.join(root, 'library/skills/uncarded/references/example.md'), 'reference');
  const skills = await loadLibrarySkills(root, false);
  assert.equal(skills[0].title, 'Uncarded');
  assert.equal(skills[0].description, 'Use this for stories');
  assert.equal(skills[0].localSource, undefined);
  assert(skills[0].files.includes('references/example.md'));
  const manifest = { schemaVersion: 1, commit: 'a'.repeat(40), templateIds: ['sample'], skills, publication: { defaultLocale: 'en', locales: ['en'] } };
  const record = { templateId: 'sample', entry: { templateId: 'sample', original: { templateName: 'Sample' }, files: [] }, locales: { en: {} } };
  const templateRoot = path.join(root, 'library/templates/catalog/sample');
  await mkdir(templateRoot, { recursive: true });
  await writeFile(path.join(root, 'library/templates/catalog/catalog.json'), JSON.stringify(manifest));
  await writeFile(path.join(templateRoot, 'template.json'), JSON.stringify(record));
  const built = await buildTemplatePublication(root, manifest.commit);
  t.after(() => rm(built.staging, { recursive: true, force: true }));
  assert.deepEqual(built.catalog.skills.map(({ objects: _objects, ...skill }: { objects?: unknown }) => skill), skills);
  const request = async (url: any) => new Response(JSON.stringify(String(url).endsWith('/template.json') ? record : built.catalog));
  const hosted = await loadHostedCatalog(request as typeof fetch);
  const catalog = new TemplateCatalog(root, { source: 'hosted', fetch: request as typeof fetch });
  assert.equal((await catalog.skillIndex()).total, 1);
  const detail = await catalog.skillDetail('uncarded');
  assert.equal(detail.instructions, skills[0].instructions);
  assert.equal(detail.localSource, undefined);
  const object = detail.objects?.find((file: { path: string }) => file.path === 'references/example.md');
  assert.equal(object?.sha256, createHash('sha256').update('reference').digest('hex'));
  assert.equal(object?.url, `${hosted.objectBaseUrl}/${object?.sha256}`);
  assert(built.uploads.some(upload => upload.object && upload.key.endsWith('/objects/' + object?.sha256)));
  assert.match(detail.workflowGuide.nextStep, /sha256/);
  await assert.rejects(catalog.get('uncarded'), /Skills are instructions/);
  await assert.rejects(catalog.detail('uncarded'), /openmotion_get_skill/);
  assert.deepEqual(restoreHostedCatalog(JSON.parse(serializeHostedCatalog(hosted)), request as typeof fetch).skills, hosted.skills);
});

test('CMS Skill tools read the shipped library without waiting on the template publication', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'skill-cms-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const offline = (async () => { throw new Error('template publication unavailable'); }) as unknown as typeof fetch;
  const catalog = new TemplateCatalog(dir, { source: 'cms', fetch: offline });
  const skills = await loadLibrarySkills();
  const index = await catalog.skillIndex();
  assert.equal(index.total, skills.length);
  assert.equal(index.source, 'cms');
  assert.equal((await readFile(index.indexPath, 'utf8')).trim().split('\n').length, skills.length);
  const detail = await catalog.skillDetail('openmotion-design-remix');
  assert.equal(detail.instructions, await readFile(path.join(detail.localSource as string, 'SKILL.md'), 'utf8'));
  await assert.rejects(catalog.index(), /unavailable|模板/);
});

test('openmotion_get_skill resolves built-in domain workflow Skills offline, derives real files, and rejects unknown or prototype keys with SKILL_NOT_FOUND', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'skill-workflow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const offline = (async () => { throw new Error('network should not be contacted for built-in workflow skills'); }) as unknown as typeof fetch;
  const catalog = new TemplateCatalog(dir, { source: 'hosted', fetch: offline });
  for (const [skillId, file, workflow, expectedEntry] of [
    ['openmotion-game', 'skills/openmotion-game/SKILL.md', 'game', 'SKILL.md'],
    ['opengame', 'skills/openmotion-game/SKILL.md', 'game', 'SKILL.md'],
    ['openmotion-video', 'skills/openmotion-video/SKILL.md', 'video', 'SKILL.md'],
    ['openmotion-production', 'skills/openmotion-video/workflows/production.md', 'production', 'workflows/production.md'],
    ['openmotion-design', 'skills/openmotion-design/SKILL.md', 'design', 'SKILL.md'],
    ['openmotion-media', 'skills/openmotion-media/SKILL.md', 'media', 'SKILL.md'],
  ] as const) {
    const detail = await catalog.skillDetail(skillId);
    assert.equal(detail.skillId, skillId);
    assert.equal(detail.source, 'workflow');
    assert.equal(detail.workflowGuide.workflow, workflow);
    assert.ok(detail.files.includes(expectedEntry), `expected ${expectedEntry} in ${JSON.stringify(detail.files)}`);
    assert.equal(detail.instructions, await readFile(path.join(process.cwd(), file), 'utf8'));
    assert.equal(detail.motionDocument.content, detail.instructions);
  }
  const cmsCatalog = new TemplateCatalog(dir, { source: 'cms', fetch: offline });
  for (const badId of ['nonexistent-skill-id', 'toString', 'constructor']) {
    await assert.rejects(cmsCatalog.skillDetail(badId), error => {
      assert.equal((error as Error & { code?: string; applied?: boolean }).code, 'SKILL_NOT_FOUND');
      assert.equal((error as Error & { applied?: boolean }).applied, false);
      assert.match(String(error), /openmotion_list_skills/);
      return true;
    });
  }
});
