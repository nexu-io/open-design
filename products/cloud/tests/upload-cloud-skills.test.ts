import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildPilotInstructions } from '../gateway/cloud/pilot/instructions.ts';
import {
  checkInlineReferencePaths,
  checkMarkdownAnchors,
  checkMarkdownBackticks,
  FORBIDDEN_SKILL_PATTERNS,
  slugifyMarkdownHeading,
  validatePrismSchema,
} from '../scripts/check-skills-v2.ts';
import {
  buildSkillInstructions,
  buildSkillPackage,
  CLOUD_SKILLS,
  frontMatterValue,
  packageDigest,
  publishSkillPackage,
  SKILL_PACKAGE_LOCALE,
  SKILL_PACKAGE_SCHEMA,
  type SkillPackage,
} from '../scripts/upload-cloud-skills.ts';

const script = path.join(import.meta.dirname, '../scripts/upload-cloud-skills.ts');
const sha256 = (text: string) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

test('cloud Skill package carries bundled L1+L2 instructions and each Skill file in stable order', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const game = '---\nname: sample-game\ndescription: "Build single-player browser games."\n---\n# Game\n';
  const media = '---\nname: sample-media\ndescription: >-\n  Run media\n  capabilities.\nlicense: MIT\n---\n';
  await mkdir(path.join(root, 'sample-game/references'), { recursive: true });
  await mkdir(path.join(root, 'sample-media'), { recursive: true });
  await writeFile(path.join(root, 'sample-game/SKILL.md'), game);
  await writeFile(path.join(root, 'sample-game/references/b.md'), 'b');
  await writeFile(path.join(root, 'sample-game/references/a.md'), 'a');
  await writeFile(path.join(root, 'sample-game/.DS_Store'), 'junk');
  await writeFile(path.join(root, 'sample-media/SKILL.md'), media);

  const customPrompt = '<business_instructions>\nL1\n</business_instructions>\n\n<host_environment>\nL2\n</host_environment>';
  const skillPackage = await buildSkillPackage(root, ['sample-game', 'sample-media'], { instructions: customPrompt });
  assert.deepEqual(skillPackage, {
    instructions: {
      content: customPrompt,
      sha256: sha256(customPrompt),
      size: Buffer.byteLength(customPrompt, 'utf8'),
    },
    skills: [
      {
        name: 'sample-game',
        description: 'Build single-player browser games.',
        files: [
          { path: 'sample-game/SKILL.md', content: game, sha256: sha256(game), size: Buffer.byteLength(game) },
          { path: 'sample-game/references/a.md', content: 'a', sha256: sha256('a'), size: 1 },
          { path: 'sample-game/references/b.md', content: 'b', sha256: sha256('b'), size: 1 },
        ],
      },
      {
        name: 'sample-media',
        description: 'Run media capabilities.',
        files: [
          { path: 'sample-media/SKILL.md', content: media, sha256: sha256(media), size: Buffer.byteLength(media) },
        ],
      },
    ],
  });
  assert.deepEqual(validatePrismSchema(skillPackage, SKILL_PACKAGE_SCHEMA), []);
  assert.equal(
    packageDigest(skillPackage),
    packageDigest(await buildSkillPackage(root, ['sample-game', 'sample-media'], { instructions: customPrompt })),
  );

  // Skill-only packages and Prism empty-version initializations `{ skills: [] }` remain schema-valid
  const skillOnly = await buildSkillPackage(root, ['sample-game'], { instructions: null });
  assert.equal('instructions' in skillOnly, false);
  assert.deepEqual(validatePrismSchema(skillOnly, SKILL_PACKAGE_SCHEMA), []);
  assert.deepEqual(validatePrismSchema({ skills: [] }, SKILL_PACKAGE_SCHEMA), []);
  assert.deepEqual(SKILL_PACKAGE_SCHEMA.required, ['skills']);

  // Malformed instructions fields fail schema validation
  assert.ok(
    validatePrismSchema({ instructions: { content: 'hi', sha256: 'bad', size: 2 }, skills: [] }, SKILL_PACKAGE_SCHEMA).length > 0,
  );

  await symlink(path.join(root, 'sample-game/SKILL.md'), path.join(root, 'sample-media/linked.md'));
  await assert.rejects(buildSkillPackage(root, ['sample-media']), /Symlinks are not packaged: sample-media\/linked\.md/);
  await rm(path.join(root, 'sample-media/linked.md'));
  await writeFile(path.join(root, 'sample-media/cover.png'), Buffer.from([0x89, 0x50, 0xff, 0xfe]));
  await assert.rejects(buildSkillPackage(root, ['sample-media']), /Only UTF-8 text files are packaged: sample-media\/cover\.png/);
});

test('front matter name must match the Skill directory', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'renamed'));
  await writeFile(path.join(root, 'renamed/SKILL.md'), '---\nname: other\ndescription: x\n---\n');
  await assert.rejects(buildSkillPackage(root, ['renamed']), /Skill name must match its directory/);
  assert.equal(frontMatterValue('---\nname: \'quoted\'\n---\n', 'name'), 'quoted');
});

test('the packaged prototype entry covers imagery even when no specialist guide is loaded', async () => {
  const { skills: [prototype] } = await buildSkillPackage(undefined, ['prototype']);
  const entry = prototype.files.find(file => file.path === 'prototype/SKILL.md')!.content;
  for (const file of prototype.files) {
    assert.doesNotMatch(file.content, /Core imagery(?:-by-type)? rule/i, file.path);
  }
  const sourcing = entry.split('**Author real interactive craftsmanship')[0]!;
  assert.match(sourcing, /original artwork[\s\S]*check (?:live|available) image capabilities/i);
  assert.match(sourcing, /automatic generation[\s\S]*submit/i);
  assert.match(sourcing, /real subjects[\s\S]*authentic/i);
  assert.match(sourcing, /SVG[\s\S]*icons/i);
  assert.match(sourcing, /code-only/i);
});

test('campaign posters load the packaged marketing profile before authoring', async () => {
  const { skills: [poster] } = await buildSkillPackage(undefined, ['poster']);
  const entry = poster.files.find(file => file.path === 'poster/SKILL.md')!.content;
  const profile = poster.files.find(file => file.path === 'poster/references/marketing-profile.md');
  assert.ok(profile);
  assert.match(entry, /Campaign posters.*product banners.*social promo cards.*print\/event posters.*\[Marketing & Campaign Poster Profile\]\(references\/marketing-profile\.md\)/);
  assert.match(profile.content, /first glance/i);
  assert.match(profile.content, /licensed user- or brand-supplied photographs/);
  assert.match(profile.content, /actual placement size/);
  assert.match(profile.content, /standalone PNG.*editable HTML\/SVG/i);
  assert.match(profile.content, /explicit image request wins even with dense copy/i);
  assert.match(profile.content, /Never claim CMYK conversion/);
});

test('packaged search workflows use bounded fact checks and carry selected images into Motion and brand kits', async () => {
  const pkg = await buildSkillPackage(undefined, ['brand', 'ppt', 'prototype', 'video']);
  const files = new Map(pkg.skills.flatMap(skill => skill.files.map(file => [file.path, file.content] as const)));
  // The host binds the tool names. Skills describe the capabilities and arguments.
  for (const tool of ['opendesign_web_search', 'opendesign_image_search', 'opendesign_image_import', 'opendesign_asset_write']) {
    assert.ok(pkg.instructions!.content.includes(tool), tool);
  }
  const motion = files.get('video/references/workflow-production.md')!;
  const brand = files.get('brand/references/brand-extraction.md')!;
  const deck = files.get('ppt/SKILL.md')!;
  const prototype = files.get('prototype/SKILL.md')!;
  for (const guide of [deck, prototype, motion, brand]) {
    assert.match(guide, /built-in web search/i);
    assert.match(guide, /at most 2 calls per turn/i);
    assert.match(guide, /stop on .*error or unavailability/i);
    assert.match(guide, /no bash crawling/i);
  }
  for (const guide of [deck, prototype]) {
    assert.match(guide, /0 calls for fictional briefs, forbidden web access or missing tools/i);
    assert.match(guide, /cite returned sources/i);
  }
  assert.match(deck, /before outlining slides.*fact-check/i);
  assert.match(prototype, /before structuring page copy.*fact-check/i);
  assert.match(files.get('video/SKILL.md')!, /Real products.*workflow-production\.md.*before scripting/);
  assert.match(motion, /before scripting.*fact-check/i);
  assert.match(motion, /"project": "_outputs".*image import item/);
  assert.match(motion, /action="import".*source: "conversation_outputs".*path: "assets\/stock\/<file>".*checkJobId.*confirmed/);
  assert.match(motion, /writable Design or Game mount.*only if authorized/);
  assert.match(motion, /params=\{ projectId, path: "assets\/stock\/<file>" \}.*same source and path/);
  assert.match(motion, /action="import".*assetId.*requestId.*params=\{ projectId, versionId \}/);
  assert.match(motion, /items\[0\]\.path.*Never embed raw.*assets\/stock/);
  assert.match(files.get('brand/SKILL.md')!, /brand name only or a blocked site.*brand-extraction\.md/i);
  assert.match(brand, /no URL.*403.*429.*Cloudflare.*timeout/);
  assert.match(brand, /official domain.*published tokens/);
  assert.match(brand, /logo\.primary=null/);
  for (const guide of [motion, brand]) {
    assert.match(guide, /0 web search, image search or image import calls/);
    assert.match(guide, /image search and image import.*scene="specific"/);
    assert.match(guide, /#1\.\.#N.*verified_free.*verified_attribution/);
    assert.match(guide, /2 (?:times )?per slot/);
  }
});

test('dry run writes the 9 skills-v2 package with generalized L1+L2 instructions and --publish needs a version', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cloud-skills-out-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'package.json');
  const dry = spawnSync(process.execPath, ['--experimental-strip-types', script, '--out', out], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Prism resource: 01306d95-1eac-45cd-a2f4-35759cd20c0d/);
  assert.match(dry.stdout, /Instructions: \d+ bytes/);
  assert.match(dry.stdout, /Dry run: nothing was uploaded\./);

  const skillPackage = JSON.parse(await readFile(out, 'utf8')) as SkillPackage;
  assert.deepEqual(validatePrismSchema(skillPackage, SKILL_PACKAGE_SCHEMA), []);
  assert.deepEqual(
    skillPackage.skills.map(skill => skill.name),
    ['brand', 'game', 'media', 'poster', 'ppt', 'prototype', 'publish', 'tv', 'video'],
  );
  assert.deepEqual(skillPackage.skills.map(skill => skill.name), [...CLOUD_SKILLS]);
  assert.deepEqual(skillPackage.instructions, buildSkillInstructions(buildPilotInstructions()));

  const prototype = skillPackage.skills.find(skill => skill.name === 'prototype')!;
  const review = prototype.files.find(file => file.path === 'prototype/SKILL.md')!.content;
  assert.match(skillPackage.instructions!.content, /Prototypes only.*viewport, section or edit does not reset the cap/);
  assert.match(review, /at most three JPEGs.*across all viewports combined/);
  assert.match(review, /full review.*artwork.*visible at each target size/i);
  assert.match(skillPackage.instructions!.content, /Prototypes only.*800 px wide and 2000 px tall/);
  assert.match(review, /final JPEG dimensions.*800 px wide and 2000 px tall.*rescale or split/i);
  assert.doesNotMatch(skillPackage.instructions!.content + review, /prototype-checks:v1/);
  const prototypeHost = skillPackage.instructions!.content.split('\n').find(line => line.includes('**Prototypes only**'))!;
  assert.match(prototypeHost, /one full review.*one targeted confirmation/i);
  const browserHost = skillPackage.instructions!.content.split('\n').find(line => line.includes('**Sandbox browser checks**'))!;
  assert.match(browserHost, /`prototype_verify`.*already loaded.*local HTTP.*chromium/i);
  assert.match(browserHost, /standalone.*only if.*absent.*top-level.*`unsupported: true`.*no check ran/i);
  assert.match(browserHost, /same scope and remaining.*budgets.*across paths/i);
  assert.match(prototypeHost, /exit status/i);
  assert.match(browserHost, /other deliverables.*3 diagnostic JPEGs.*per check/i);
  assert.match(prototypeHost, /3 JPEGs.*full review.*1.*confirmation/i);
  // Browser routing belongs to the host. The portable skill describes the evidence contract.
  assert.match(browserHost, /preview.*debug.*review/i);
  assert.match(browserHost, /standalone.*nonzero/i);
  assert.match(review, /all.*IDs.*viewports/i);
  assert.match(review, /unresolved|unverified/i);
  assert.match(review, /expected.*state/i);
  assert.match(review, /same.*project/i);
  for (const file of prototype.files) {
    assert.doesNotMatch(file.content, /prototype_verify|allowedChecks/, file.path);
  }
  // References load after the entry Skill and must respect the selected browser path.
  for (const file of prototype.files.filter(f => f.path.startsWith('prototype/references/'))) {
    assert.doesNotMatch(file.content, /serve\s+the\s+(?:mounted|updated)\s+\w+\s+over\s+local\s+HTTP/i, file.path);
  }
  assert.match(review, /before.*full review.*main journeys/i);
  assert.match(review, /independent flows.*fresh browser context.*dependent actions/i);
  assert.match(review, /visible and enabled.*expected visible result/i);
  assert.match(review, /missing.*skipped.*unverified/i);
  assert.match(review, /one repair batch.*targeted confirmation/i);
  assert.match(review, /shared styles.*navigation.*breakpoints/i);
  assert.match(review, /single full review/i);
  assert.match(review, /stop.*unverified/i);
  assert.doesNotMatch(review, /broaden checks|fix and retry the affected check/i);

  assert.doesNotMatch(skillPackage.instructions!.content, /runSelfTests|selfTestReport/);
  for (const name of ['game', 'video', 'media', 'poster']) {
    const skill = skillPackage.skills.find(item => item.name === name)!;
    const entry = skill.files.find(file => file.path === `${name}/SKILL.md`)!.content;
    if (name === 'game') {
      assert.match(entry, /window\.__omGame\.runSelfTests\(\)/);
      assert.match(entry, /params\.selfTestReport/);
    } else {
      assert.doesNotMatch(entry, /runSelfTests|selfTestReport/);
    }
  }

  for (const skill of skillPackage.skills) {
    for (const file of skill.files) {
      const source = path.join('skills-v2', file.path);
      const bytes = await readFile(source);
      assert.equal(file.content, bytes.toString('utf8'));
      assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
      assert.equal(file.size, bytes.byteLength);
      assert.doesNotMatch(file.content, /\bopenmotion_[a-z0-9_]+\b/i);
    }
  }

  const publishSkill = skillPackage.skills.find(skill => skill.name === 'publish')!;
  const publishEntry = publishSkill.files.find(file => file.path === 'publish/SKILL.md')!.content;
  for (const reference of ['crazygames', 'xiaohongshu-minitool', 'openpaas-runtime3', 'playgama']) {
    const relative = `references/${reference}.md`;
    assert.ok(publishEntry.includes(`](${relative})`), `Expected publish/SKILL.md to link ${relative}`);
    assert.ok(publishSkill.files.some(file => file.path === `publish/${relative}`));
  }

  const published = spawnSync(process.execPath, ['--experimental-strip-types', script, '--publish', '--out', out], { encoding: 'utf8' });
  assert.equal(published.status, 1);
  assert.match(published.stderr, /Expected --version with --publish/);
});

const RESOURCE = '01306d95-1eac-45cd-a2f4-35759cd20c0d';
const SAMPLE: SkillPackage = {
  instructions: buildSkillInstructions('<business_instructions>\ntest\n</business_instructions>'),
  skills: [{ name: 'sample', description: 'd', files: [{ path: 'sample/SKILL.md', content: 'x', sha256: sha256('x'), size: 1 }] }],
};

// A fake Prism CLI: answers queries from `state`, records every write with its command JSON.
function fakePrism(state: { schemas: { id: string; state: string; schema_json: unknown }[]; delivery?: string[]; existing?: { id: string; state: string } }) {
  const writes: { args: readonly string[]; body?: Record<string, unknown> }[] = [];
  const delivery = [...(state.delivery ?? ['succeeded'])];
  let revision = 1;
  let created = state.existing ? { ...state.existing, semantic_version: '' } : undefined;
  const run = async (args: readonly string[]) => {
    const fileArg = args.indexOf('--file');
    const body = fileArg >= 0 ? JSON.parse(await readFile(args[fileArg + 1], 'utf8')) as Record<string, unknown> : undefined;
    if (args[1] === 'query') {
      if (body!.kind === 'schemas') return { items: state.schemas.map(({ id, state: s }) => ({ id, state: s })) };
      if (body!.kind === 'schema') return { schema: state.schemas.find(schema => schema.id === body!.id) };
      if (body!.kind === 'versions') return { items: created ? [{ ...created, semantic_version: body!.search }] : [] };
      if (body!.kind === 'version') return { items: [{ id: body!.id, edit_revision: revision }] };
      if (body!.kind === 'publication') return { publication: { id: body!.id, generation: 3, delivery_status: delivery.shift() ?? 'pending' } };
      throw new Error(`unexpected query ${String(body!.kind)}`);
    }
    assert.ok(args.includes('--receipt'));
    writes.push({ args, body });
    revision += 1;
    if (args[2] === 'create') created = { id: args[args.indexOf('--version-id') + 1], state: 'editing', semantic_version: '' };
    if (body?.operation === 'publish-dev') return { result: { id: 'pub-1', deliverId: 'pub-1' } };
    return { result: {} };
  };
  return { run, writes };
}

test('publish stops before any write when no published Schema matches', async () => {
  for (const schemas of [[], [{ id: 's1', state: 'in_review', schema_json: SKILL_PACKAGE_SCHEMA }], [{ id: 's2', state: 'published', schema_json: { type: 'object' } }]]) {
    const prism = fakePrism({ schemas });
    await assert.rejects(publishSkillPackage(SAMPLE, { resourceId: RESOURCE, version: '1.0.0', run: prism.run }), /no published Schema equal to SKILL_PACKAGE_SCHEMA/);
    assert.equal(prism.writes.length, 0);
  }
});

test('publish creates the version, stores the package and publishes it to dev/default', async () => {
  const schema = JSON.parse(JSON.stringify(SKILL_PACKAGE_SCHEMA));
  const prism = fakePrism({ schemas: [{ id: 'schema-1', state: 'published', schema_json: schema }], delivery: ['pending', 'succeeded'] });
  const result = await publishSkillPackage(SAMPLE, { resourceId: RESOURCE, version: '1.2.0', run: prism.run, pollMs: 1 });
  assert.equal(prism.writes.length, 3);
  const [create, contents, publish] = prism.writes;
  assert.deepEqual(create.args.slice(0, 6), ['resources', 'versions', 'create', RESOURCE, '--version', '1.2.0']);
  const versionId = create.args[create.args.indexOf('--version-id') + 1];
  assert.match(versionId, /^ver_[0-9a-f]{32}$/);
  assert.deepEqual(contents.body, {
    operation: 'replace-contents', resourceId: RESOURCE, type: 'version', versionId, schemaId: 'schema-1', expectedRevision: 2,
    contents: { [SKILL_PACKAGE_LOCALE]: JSON.stringify(SAMPLE) },
  });
  assert.deepEqual(publish.body, { operation: 'publish-dev', resourceId: RESOURCE, channel: 'default', versionId, expectedRevision: 3 });
  assert.deepEqual(result, { resourceId: RESOURCE, version: '1.2.0', versionId, schemaId: 'schema-1', publicationId: 'pub-1', generation: 3 });
});

test('publish resumes an editing version with the same number and refuses a released one', async () => {
  const schemas = [{ id: 'schema-1', state: 'published', schema_json: SKILL_PACKAGE_SCHEMA }];
  const resumed = fakePrism({ schemas, existing: { id: 'ver_' + 'a'.repeat(32), state: 'editing' } });
  const result = await publishSkillPackage(SAMPLE, { resourceId: RESOURCE, version: '1.0.0', run: resumed.run, pollMs: 1 });
  assert.equal(result.versionId, 'ver_' + 'a'.repeat(32));
  assert.deepEqual(resumed.writes.map(write => write.body?.operation ?? write.args[2]), ['replace-contents', 'publish-dev']);

  const released = fakePrism({ schemas, existing: { id: 'ver_' + 'b'.repeat(32), state: 'released' } });
  await assert.rejects(publishSkillPackage(SAMPLE, { resourceId: RESOURCE, version: '1.0.0', run: released.run }), /already released/);
  assert.equal(released.writes.length, 0);
});

test('publish reports a failed dev delivery', async () => {
  const prism = fakePrism({ schemas: [{ id: 'schema-1', state: 'published', schema_json: SKILL_PACKAGE_SCHEMA }], delivery: ['failed'] });
  await assert.rejects(publishSkillPackage(SAMPLE, { resourceId: RESOURCE, version: '1.0.0', run: prism.run, pollMs: 1 }), /failed to deliver/);
});

test('checkMarkdownBackticks validates CommonMark inline spans and fenced code blocks', () => {
  const validDoc = [
    '# Heading',
    'Single `code` and nested `` `code` `` and triple ```raw``` spans.',
    'Escaped backtick \\` in prose, plus escaped backslash before code \\\\`ok`.',
    'Code span holding a single backslash: `\\`.',
    'Prose fence tag reference: ONE fenced ```opendesign-choice-card JSON block (`{ id }`).',
    '```js',
    'const template = `unclosed inside fenced block ${x};',
    '```',
    '~~~txt',
    'another `unbalanced` line with orphan ` inside tilde fence',
    '~~~',
  ].join('\n');
  assert.deepEqual(checkMarkdownBackticks(validDoc), []);

  const orphanSingle = checkMarkdownBackticks('Run verification(studio="game")` now.');
  assert.equal(orphanSingle.length, 1);
  assert.match(orphanSingle[0], /line 1: unbalanced inline backtick/);

  const unclosedDouble = checkMarkdownBackticks('Broken `` `code` span');
  assert.equal(unclosedDouble.length, 1);
  assert.match(unclosedDouble[0], /line 1: unbalanced inline backtick/);

  const danglingTriple = checkMarkdownBackticks('Stray ``` without fence tag');
  assert.equal(danglingTriple.length, 1);
  assert.match(danglingTriple[0], /line 1: unbalanced inline backtick/);

  const unclosedFence = checkMarkdownBackticks('Intro\n```json\n{"a": 1}\n');
  assert.equal(unclosedFence.length, 1);
  assert.match(unclosedFence[0], /line 2: unclosed fenced code block/);

  const unclosedTildeFence = checkMarkdownBackticks('~~~md\nhello');
  assert.equal(unclosedTildeFence.length, 1);
  assert.match(unclosedTildeFence[0], /line 1: unclosed fenced code block/);
});

test('checkInlineReferencePaths catches missing backticked reference files outside fences', () => {
  const skillFileSet = new Set(['SKILL.md', 'references/valid.md']);
  const content = [
    'Read `references/valid.md` and `references/valid.md#section` first.',
    '```md',
    'Ignored inside fence: `references/does-not-exist.md`',
    '```',
    'Broken path: `references/game-lookup.md`.',
  ].join('\n');
  const errs = checkInlineReferencePaths(content, skillFileSet);
  assert.equal(errs.length, 1);
  assert.match(errs[0], /line 5: broken inline reference path `references\/game-lookup\.md`/);
});

test('checkMarkdownAnchors validates same-file and cross-file heading fragments with GitHub slugification', () => {
  assert.equal(
    slugifyMarkdownHeading('Audio-Visual Anchors: Use When Sound Carries a Role'),
    'audio-visual-anchors-use-when-sound-carries-a-role',
  );
  assert.equal(slugifyMarkdownHeading('Foo & Bar (`baz`)'), 'foo--bar-baz');
  assert.equal(
    slugifyMarkdownHeading('Client Hook Contract (`window.__omGame`)'),
    'client-hook-contract-window__omgame',
  );
  assert.equal(
    slugifyMarkdownHeading('**Bold** and __under__ with `` `__code__` ``'),
    'bold-and-under-with-__code__',
  );

  const validFiles = new Map<string, string>([
    [
      'media/references/materials.md',
      [
        '# Shared materials',
        '## Generation boundary',
        '### Generation timing ladder',
        '## Overview',
        '## Overview',
      ].join('\n'),
    ],
    [
      'video/references/workflow.md',
      [
        '# Workflow',
        '## Audio-Visual Anchors: Use When Sound Carries a Role',
        '### Client Hook Contract (`window.__omGame`)',
        'See [self](#audio-visual-anchors-use-when-sound-carries-a-role).',
        'See [hook](#client-hook-contract-window__omgame).',
        'See [boundary](../../media/references/materials.md#generation-boundary).',
        'See [ladder](../../media/references/materials.md#generation-timing-ladder).',
        'See [dup](../../media/references/materials.md#overview-1).',
        'Inline code `[ignored](#missing)` and external [docs](https://example.com#missing) are skipped.',
        '```md',
        '[ignored-in-fence](#missing)',
        '```',
      ].join('\n'),
    ],
  ]);
  assert.deepEqual(checkMarkdownAnchors(validFiles), []);

  const brokenFiles = new Map<string, string>([
    ['media/references/materials.md', '## Generation boundary\n'],
    [
      'video/references/workflow.md',
      [
        '# Workflow',
        '### Client Hook Contract (`window.__omGame`)',
        'Bad self [link](#non-existent).',
        'Bad stripped-underscore [link](#client-hook-contract-windowomgame).',
        'Bad cross [link](../../media/references/materials.md#removed-heading).',
      ].join('\n'),
    ],
  ]);
  const errs = checkMarkdownAnchors(brokenFiles);
  assert.equal(errs.length, 3);
  assert.match(errs[0], /video\/references\/workflow\.md \(line 3\): broken anchor -> #non-existent/);
  assert.match(errs[1], /video\/references\/workflow\.md \(line 4\): broken anchor -> #client-hook-contract-windowomgame/);
  assert.match(errs[2], /video\/references\/workflow\.md \(line 5\): broken anchor -> \.\.\/\.\.\/media\/references\/materials\.md#removed-heading/);
});

test('FORBIDDEN_SKILL_PATTERNS catches cloud-incompatible leaks with zero false positives on safe text', () => {
  const matchLabels = (text: string): string[] =>
    FORBIDDEN_SKILL_PATTERNS.filter(({ regex }) => {
      regex.lastIndex = 0;
      return regex.test(text);
    }).map(({ label }) => label);

  const forbiddenSamples: ReadonlyArray<[string, string]> = [
    ['Use openmotion_* or opendesign_* tools', 'legacy openmotion_* tool'],
    ['Use opendesign_* tools', 'hardcoded opendesign_* tool'],
    ['Call tv_get_canvas or tv_run_workflow directly', 'legacy tv_* tool'],
    ['Invoke opentv_batch_build_workflow or opentv_stitch_video', 'legacy opentv_* tool'],
    ['Inspect opentv://skills/director resource', 'legacy opentv:// URI'],
    ['Read openmotion-director and openmotion-template-to-video and openmotion-recreate', 'legacy skill name'],
    ['Route via (api|motion-api) host', 'host API route leak'],
    ['Fetch <host-served-asset-url> or <host-served-path> or <runtimeRoot>', 'broken replacement placeholder'],
    ['Use <absolute-path-to-store-images> or <hyperframesCli>', 'broken replacement placeholder'],
    ['Call "OpenMotion MCP tools" or {"tool": "x"} or media use discovery', 'garbled tool-replacement literal'],
    ['Avoid the local preview host, the local preview host loop', 'garbled tool-replacement literal'],
    ['Run project verification(studio="game", verifier="validate")', 'broken pseudo-tool-call artifact'],
    ['Restore via game status update("ready")', 'broken pseudo-tool-call artifact'],
    ['Call preview opening({target: "templates"})', 'broken pseudo-tool-call artifact'],
    ['Call game wechat(id, action)', 'broken pseudo-tool-call artifact'],
    ['Saved in ~/.config/opendesign-wechat/ or ~/.cache/fonts', 'local home dotfile/cache path'],
    ['Read OD_NODE_BIN, OD_BIN, or openmotion-install.json', 'local runtime env var or install manifest'],
    ['Run scripts/prepare-font.ts or scripts/audit-original-remake.mjs or hyperframes.mjs', 'local repo/runtime script path'],
    ['Use codex:image-generation or tools live-artifacts or MCP resources/read', 'host-specific/desktop tool or MCP protocol leak'],
    ['Pass action="open_in" or action: "inspect" or action: "transcript"', 'disabled cloud action or desktop-only parameter'],
    ['Pass sourcePath or caption_add', 'disabled cloud action or desktop-only parameter'],
    ['Inside a read-only sandbox or `read-only` sandboxes', 'read-only sandbox contradiction'],
    ['Emit <question-form> blocks', 'deprecated host form tag'],
    ['Platforms such as ChatCut or templates/game-kits/ or templates/games/', 'competitor or repo-internal asset/code leak'],
    ['See apps/daemon/src/, shared/game-contract, packages/opengame-sdk, buildPlatformPackage, buildChannelExportPackage, markDeliverable', 'competitor or repo-internal asset/code leak'],
    ['Call write_files or OpenMotion MCP or project file writing', 'stale cloud-incompatible MCP/tool token'],
    ['Use preview annotation management or design file editing or section="start"', 'stale cloud-incompatible MCP/tool token'],
    ['Check the the duplicate word', 'stale cloud-incompatible MCP/tool token'],
  ];

  for (const [sample, expectedLabel] of forbiddenSamples) {
    const labels = matchLabels(sample);
    assert.ok(
      labels.includes(expectedLabel),
      `Expected "${sample}" to trigger "${expectedLabel}", got: [${labels.join(', ')}]`,
    );
  }

  const safeSamples = [
    "window.parent.postMessage({ type: 'openmotion:cta', url }, '*');",
    '> Written for OpenMotion; see ../PROVENANCE.md for MIT attribution.',
    'Run taptap-cli version or upload via miniprogram-ci in Desktop Studio.',
    'Download <exportUrl>, check <filesUrl>, and preview at <playUrl> on <origin> for <slug> (<gameId>).',
    'Identify exact target channel(s) and compute log(n+1) before building.',
    'function track(id) { return run(id); } const out = await build(id);',
    'References are mounted read-only at /workspace/refs/<projectId>/.',
    'Bundle scripts/game.js inside the mounted project directory.',
  ];

  for (const safe of safeSamples) {
    assert.deepEqual(
      matchLabels(safe),
      [],
      `Expected safe sample to produce zero forbidden matches: "${safe}"`,
    );
  }
});

test('video, tv, and media skills route stylized anime/AI videos away from code-rendered Motion Studio (OPEND-9736)', async () => {
  const pkg = await buildSkillPackage(undefined, ['tv', 'video', 'media']);
  const byName = new Map(pkg.skills.map(skill => [skill.name, skill]));
  const tvSkill = byName.get('tv')!;
  const videoSkill = byName.get('video')!;
  const mediaSkill = byName.get('media')!;

  assert.match(tvSkill.description, /stylized anime/i);
  assert.match(videoSkill.description, /Do NOT trigger for anime\/stylized AI videos/i);
  assert.match(mediaSkill.description, /standalone AI video clips/i);

  const videoBody = videoSkill.files.find(file => file.path === 'video/SKILL.md')!.content;
  assert.match(videoBody, /Exclude generative anime & narrative AI videos/i);
  assert.match(videoBody, /never substitute code-rendered HTML\/GSAP motion graphics/i);
});
