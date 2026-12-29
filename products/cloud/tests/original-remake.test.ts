import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditOriginalRemake, readZipArchive, renderAuditMarkdown } from '../scripts/audit-original-remake.mjs';
import { zip } from '../scripts/zip.mjs';
import { dispatchGameTool, GameProjects } from '../game-projects.ts';
import { CLAUDE_SUPER_AGENT_INSTRUCTIONS, SUPER_AGENT_INSTRUCTIONS } from '../gateway/super-agent.ts';
import { hasOriginalRemakeIntent } from '../shared/game-contract.ts';
import { getWorkflow, readWorkflowResource } from '../shared/workflow.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const auditScript = path.join(repoRoot, 'scripts/audit-original-remake.mjs');

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

async function createCleanProject(dir: string) {
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await mkdir(path.join(dir, 'design'), { recursive: true });

  const files: Record<string, { content: string; category: string; origin: string; license: string; notes: string }> = {
    'index.html': {
      content: '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>星穹猫语</title><link rel="stylesheet" href="./style.css"></head><body><canvas id="game"></canvas><script type="module" src="./src/main.js"></script></body></html>\n',
      category: 'code',
      origin: 'original-authored',
      license: 'Proprietary-Creator-Original',
      notes: 'Original HTML entry shell',
    },
    'style.css': {
      content: 'body { margin: 0; font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #0c0e1c; color: #f6f8ff; }\n',
      category: 'code',
      origin: 'original-authored',
      license: 'Proprietary-Creator-Original',
      notes: 'Original responsive stylesheet using OS system-safe font stack',
    },
    'src/main.js': {
      content: 'export function bootOriginalGame() { return "starlight-cat-mage-v1-clean-room"; }\n',
      category: 'code',
      origin: 'original-authored',
      license: 'Proprietary-Creator-Original',
      notes: 'Original modular runtime entry',
    },
  };

  const provenanceFiles = [];
  for (const [rel, meta] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    await writeFile(abs, meta.content, 'utf8');
    provenanceFiles.push({
      path: rel,
      category: meta.category,
      origin: meta.origin,
      license: meta.license,
      authorOrTool: 'Clean-room scratch authorship',
      sha256: sha256(meta.content),
      notes: meta.notes,
    });
  }

  await writeFile(
    path.join(dir, 'design/gameplay-spec.md'),
    '# Abstract Gameplay Spec\nPure text rules extracted without copying source assets.\n',
    'utf8',
  );

  const provenance = {
    schemaVersion: 1,
    project: {
      id: 'starlight-cat-mage',
      title: 'Starlight Cat Mage',
      titleZh: '星穹猫语',
      remakeMethod: 'clean-room-original-remake',
      referenceGenre: 'top-down roguelite survivor',
      generatedAt: '2026-12-01T00:00:00.000Z',
    },
    fonts: [
      { family: 'system-ui', type: 'system-safe', license: 'OS-provided system font stack' },
    ],
    files: provenanceFiles,
  };
  await writeFile(path.join(dir, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n', 'utf8');
  return { provenance, files };
}

test('Clean-Room Original Remake workflow is registered across MCP schemes and standalone entry Skill', async () => {
  const doc = await getWorkflow('remake', 'game');
  assert.equal(doc.documentId, 'skills/openmotion-game/references/game-original-remake.md');
  assert.match(doc.content, /Stage 1/);
  assert.match(doc.content, /Stage 2/);
  assert.match(doc.content, /Stage 3/);
  assert.match(doc.content, /Stage 4/);
  assert.match(doc.content, /Stage 5/);
  assert.match(doc.content, /Audit-First Triage/);
  assert.match(doc.content, /Green \(`status="clean"`/);
  assert.match(doc.content, /Yellow \(`status="needs-compliance"`/);
  assert.match(doc.content, /Red \(`status="template-risk"`/);
  assert.match(doc.content, /tt\.navigateToScene/);
  assert.match(doc.content, /openmotion_game_compliance_audit/);
  assert.match(doc.content, /audit-original-remake\.mjs/);
  assert.match(doc.content, /COMMERCIAL_AUDIT\.md/);
  assert.match(doc.content, /provenance\.json/);
  assert.match(doc.content, /Must-Preserve Feel/);
  assert.match(doc.content, /Four-Axis/);
  assert.match(doc.content, /ast-code-similarity/);
  assert.match(doc.content, /image-perceptual-dedup/);
  assert.match(doc.content, /platform-review-readiness/);
  assert.match(doc.content, /洗版权/);
  assert.match(doc.content, /does \*\*not\*\* provide legal advice/i);

  for (const uri of [
    'openmotion://workflow/game/remake',
    'opendesign://workflow/game/remake',
    'opengame://workflow/game/remake',
  ]) {
    const res = await readWorkflowResource(uri, '/unused');
    const parsed = JSON.parse(res.text);
    assert.equal(parsed.documentId, 'skills/openmotion-game/references/game-original-remake.md', uri);
    if (uri.startsWith('opendesign://')) {
      assert.match(parsed.content, /opendesign_verify\(studio="game", verifier="compliance"\)/);
      assert.match(parsed.content, /opendesign_present/);
    }
  }

  const gameSkill = await getWorkflow('start', 'game');
  assert.ok(gameSkill.references.some(ref => ref.documentId === 'skills/openmotion-game/references/game-original-remake.md'));
  assert.match(gameSkill.content, /openmotion:\/\/workflow\/game\/remake/);

  const standaloneSkill = await readFile(path.join(repoRoot, '.agents/skills/opengame-original-remake/SKILL.md'), 'utf8');
  const frontmatter = standaloneSkill.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  assert.match(frontmatter, /^name: opengame-original-remake$/m);
  assert.doesNotMatch(frontmatter, /\p{Script=Han}/u);
  assert.match(standaloneSkill, /game-original-remake\.md/);
  assert.match(standaloneSkill, /openmotion_game_compliance_audit/);
});

test('hasOriginalRemakeIntent routes commercial/IP/de-templating requests away from Fast Path without hijacking 0->1 scratch games', async () => {
  // Explicit remake / de-templating / IP audit terms match in any context
  for (const positive of [
    '帮我做一版原创重制，避免版权侵权，方便申请软著',
    '把这个模板一键翻新，去模板化重做',
    '帮我把这个游戏去 Cocos 重写',
    '这个模板直接用算不算侵权？',
    '去模板化，不商用，但我要避免侵权',
    '不商用，帮我去模板化避免版权风险',
    '去模板化，不需要软著',
    '不需要软著，直接去模板化',
    '不要软著，帮我原创重制',
    'Clean-room original remake for commercial release on WeChat',
    'Help me de-template this game so it is copyright-safe',
  ]) {
    assert.equal(hasOriginalRemakeIntent(positive), true, `Expected true for: ${positive}`);
    assert.equal(hasOriginalRemakeIntent(positive, { isTemplateContext: true }), true, `Expected true on template for: ${positive}`);
  }

  // Commercial / store release prompts trigger remake ONLY in built-in template contexts, NOT on 0->1 scratch games
  for (const scratchCommercial of [
    '帮我做一个能变现的消除类小游戏',
    '帮我做一个准备上架TapTap的像素肉鸽游戏',
    '做一个可以商用的益智拼图游戏',
    '我想把末日特工队拿去直接商用，上架微信小游戏',
    '发布到微信小游戏',
  ]) {
    assert.equal(hasOriginalRemakeIntent(scratchCommercial, { isTemplateContext: false }), false, `Must not hijack 0->1 scratch game: ${scratchCommercial}`);
    assert.equal(hasOriginalRemakeIntent(scratchCommercial, { isTemplateContext: true }), true, `Expected true on template copy: ${scratchCommercial}`);
  }

  // Negations & casual tweaks must stay false even on template copies
  for (const negative of [
    '',
    '把主角换成小猫，速度调快一点',
    '改成像素风，难度调高一倍',
    '我就自己玩不商用，随便改改配色',
    '随便玩玩不需要商用上架',
    'Just for fun, personal use only, not for commercial release',
    'Weave through swarms of urban zombies with one-finger joystick movement.',
    'Build this game as-is',
    '换个红色背景再加个连击特效',
  ]) {
    assert.equal(hasOriginalRemakeIntent(negative, { isTemplateContext: true }), false, `Expected false for: ${negative}`);
  }

  // Global System Prompts must stay slim (thin 1-sentence pointer, not bloated multi-stage instructions)
  for (const prompt of [SUPER_AGENT_INSTRUCTIONS, CLAUDE_SUPER_AGENT_INSTRUCTIONS]) {
    assert.match(prompt, /(?:opendesign|openmotion):\/\/workflow\/game\/remake/);
    assert.match(prompt, /never edit copied template files in place/i);
    assert.doesNotMatch(prompt, /scripts\/audit-original-remake\.mjs/);
  }

  const workspace = await mkdtemp(path.join(tmpdir(), 'om-remake-route-'));
  try {
    const templatesDir = path.join(workspace, 'templates');
    const tplDir = path.join(templatesDir, 'survivor-sample');
    await mkdir(tplDir, { recursive: true });
    await writeFile(path.join(tplDir, 'game.json'), JSON.stringify({
      id: 'survivor-sample',
      title: 'Sample Survivor',
      description: 'Dodge swarms and level up.',
      controls: 'Drag joystick to move.',
      genre: 'shooter',
      style: 'anime',
      setting: 'modern',
      multiplayer: false,
      maxPlayers: 1,
      status: 'published',
      source: 'template',
      cover: 'cover.webp',
      orientation: 'portrait',
    }));
    await writeFile(path.join(tplDir, 'index.html'), '<!doctype html><title>Sample</title>');
    await writeFile(path.join(tplDir, 'cover.webp'), Buffer.from('fake-webp'));

    const service = new GameProjects(workspace, templatesDir);
    const remixed = await service.remix('survivor-sample');
    assert.match(remixed.agentInstruction, /opendesign:\/\/workflow\/game\/remake/);
    assert.match(remixed.agentInstruction, /opendesign_verify\(studio="game", verifier="compliance"\)/);
    assert.match(remixed.agentInstruction, /DO NOT use the zero-rebuild fast path and DO NOT edit copied template files in place/);

    // Brand-new 0->1 scratch game asking for commercial/TapTap must NOT inject heavy remake directive
    const scratchCommercialCreate = await service.create({
      prompt: '帮我做一个准备上架TapTap的像素肉鸽游戏',
      genre: 'shooter',
      style: null,
      setting: 'space',
      multiplayer: false,
      orientation: 'portrait',
    });
    assert.doesNotMatch(scratchCommercialCreate.agentInstruction, /(?:opendesign|openmotion):\/\/workflow\/game\/remake/);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('auditOriginalRemake PASSES a clean-room original project (and optional OFL-licensed font)', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'om-audit-clean-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await createCleanProject(dir);

  const report = await auditOriginalRemake({
    targetDir: dir,
    includeTemplates: true,
  });
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.passed, true, JSON.stringify(report.checks, null, 2));
  assert.equal(report.summary.checksTotal, 8);
  assert.equal(report.summary.checksPassed, 8);
  assert.equal(report.summary.totalFindings, 0);

  const provCheck = report.checks.find(c => c.id === 'provenance-coverage');
  assert.equal(provCheck?.metrics.coveragePercent, 100);

  const md = renderAuditMarkdown(report);
  assert.match(md, /PASS — 全部 8 项原创商业重制自查通过/);
  assert.match(md, /不构成法律意见、版权鉴定或商用合规兜底承诺/);
  assert.match(md, /`src\/main\.js`/);

  // Also test a clean project bundling an explicitly OFL-licensed font + LICENSE file
  await mkdir(path.join(dir, 'fonts'), { recursive: true });
  const fontBuf = Buffer.from('FAKE_WOFF2_ORIGINAL_OPEN_FONT_PAYLOAD_FOR_UNIT_TEST_0123456789');
  const licenseBuf = Buffer.from('SIL OPEN FONT LICENSE Version 1.1 - Free for commercial use.\n');
  await writeFile(path.join(dir, 'fonts/demo-ofl.woff2'), fontBuf);
  await writeFile(path.join(dir, 'fonts/OFL.txt'), licenseBuf);
  const prov = JSON.parse(await readFile(path.join(dir, 'provenance.json'), 'utf8'));
  prov.files.push(
    {
      path: 'fonts/demo-ofl.woff2',
      category: 'font',
      origin: 'open-source-licensed',
      license: 'SIL OFL 1.1',
      authorOrTool: 'Open Font Project',
      sha256: sha256(fontBuf),
      notes: 'Verified commercial-free font',
    },
    {
      path: 'fonts/OFL.txt',
      category: 'doc',
      origin: 'open-source-licensed',
      license: 'SIL OFL 1.1',
      authorOrTool: 'Open Font Project',
      sha256: sha256(licenseBuf),
      notes: 'Upstream font license text',
    },
  );
  await writeFile(path.join(dir, 'provenance.json'), JSON.stringify(prov, null, 2));

  const reportWithOfl = await auditOriginalRemake({ targetDir: dir, includeTemplates: false });
  assert.equal(reportWithOfl.passed, true, JSON.stringify(reportWithOfl.checks, null, 2));
});

test('negative verification: auditOriginalRemake FAILS on all 8 violation categories', async t => {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'om-audit-neg-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));

  // 1. Engine compile residue + sharded font + SDK bundle
  const engineDir = path.join(sandbox, 'bad-engine');
  await createCleanProject(engineDir);
  await mkdir(path.join(engineDir, 'cocos-js'), { recursive: true });
  await mkdir(path.join(engineDir, 'assets/tyqSDKBundle'), { recursive: true });
  await mkdir(path.join(engineDir, 'assets/common/native/b3'), { recursive: true });
  await writeFile(path.join(engineDir, 'cocos-js/cc.js'), '/* compiled cocos runtime */');
  await writeFile(path.join(engineDir, 'src/settings.json'), JSON.stringify({ CocosEngine: '3.8.3', projectBundles: ['main', 'tyqSDKBundle'] }));
  await writeFile(path.join(engineDir, 'application.js'), 'System.import("cc"); fetch("src/settings.json");');
  await writeFile(path.join(engineDir, 'assets/tyqSDKBundle/index.js'), 'export const sdk = 1;');
  await writeFile(path.join(engineDir, 'assets/common/native/b3/text.ttf.part0'), Buffer.from('sharded-font-bytes-012345678901234567890'));
  const engineReport = await auditOriginalRemake({ targetDir: engineDir, includeTemplates: false });
  assert.equal(engineReport.passed, false);
  assert.equal(engineReport.checks.find(c => c.id === 'engine-compile-residue')?.passed, false);
  assert.equal(engineReport.checks.find(c => c.id === 'fonts-and-externals')?.passed, false);
  assert.equal(engineReport.checks.find(c => c.id === 'provenance-coverage')?.passed, false);

  // 2. SHA-256 duplicate (renamed file copied from --source-zip and --source-dir)
  const sourcePayload = Buffer.from('UNIQUE_TEMPLATE_SPRITE_BINARY_BYTES_DO_NOT_COPY_9876543210_ABCDEF');
  const sourceDir = path.join(sandbox, 'ref-source');
  await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, 'game.json'), JSON.stringify({ id: 'cosmic-ref-tpl', title: 'Forbidden Source Title' }));
  await writeFile(path.join(sourceDir, 'hero.png'), sourcePayload);
  const sourceZipPath = path.join(sandbox, 'ref-source.zip');
  await writeFile(sourceZipPath, zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id: 'cosmic-ref-tpl', title: 'Forbidden Source Title' })) },
    { name: 'hero.png', data: sourcePayload },
  ], { deflate: true }));

  const dupDir = path.join(sandbox, 'bad-dup');
  await createCleanProject(dupDir);
  await writeFile(path.join(dupDir, 'renamed-sprite.png'), sourcePayload);
  const dupProv = JSON.parse(await readFile(path.join(dupDir, 'provenance.json'), 'utf8'));
  dupProv.files.push({
    path: 'renamed-sprite.png',
    category: 'art',
    origin: 'original-authored',
    license: 'Proprietary-Creator-Original',
    sha256: sha256(sourcePayload),
  });
  await writeFile(path.join(dupDir, 'provenance.json'), JSON.stringify(dupProv, null, 2));

  const dupViaZip = await auditOriginalRemake({ targetDir: dupDir, includeTemplates: false, sourceZip: sourceZipPath });
  assert.equal(dupViaZip.passed, false);
  assert.equal(dupViaZip.checks.find(c => c.id === 'sha256-dedup')?.passed, false);
  assert.equal(dupViaZip.checks.find(c => c.id === 'sha256-dedup')?.metrics.duplicateFiles, 1);

  const dupViaDir = await auditOriginalRemake({ targetDir: dupDir, includeTemplates: false, sourceDir });
  assert.equal(dupViaDir.checks.find(c => c.id === 'sha256-dedup')?.passed, false);

  // 3. Unlicensed font + external CDN link
  const fontExtDir = path.join(sandbox, 'bad-font-ext');
  await createCleanProject(fontExtDir);
  await writeFile(path.join(fontExtDir, 'mystery.ttf'), Buffer.from('MYSTERY_COMMERCIAL_FONT_PAYLOAD_01234567890123456789'));
  await writeFile(
    path.join(fontExtDir, 'index.html'),
    '<!doctype html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans"><script src="https://cdn.jsdelivr.net/npm/foo/bar.js"></script></head><body></body>',
  );
  const fontExtReport = await auditOriginalRemake({ targetDir: fontExtDir, includeTemplates: false });
  const fontCheck = fontExtReport.checks.find(c => c.id === 'fonts-and-externals');
  assert.equal(fontCheck?.passed, false);
  assert.ok(fontCheck?.findings.some(f => f.rule === 'unlicensed-font-binary'));
  assert.ok(fontCheck?.findings.some(f => f.rule === 'unauthorized-external-cdn-or-sdk'));

  // 4. Protected IP & dynamic source title leak
  const ipDir = path.join(sandbox, 'bad-ip');
  await createCleanProject(ipDir);
  await writeFile(path.join(ipDir, 'src/main.js'), 'export const banner = "末日特工队 & Forbidden Source Title";\n');
  const ipReport = await auditOriginalRemake({ targetDir: ipDir, includeTemplates: false, sourceZip: sourceZipPath });
  const ipCheck = ipReport.checks.find(c => c.id === 'protected-ip-scan');
  assert.equal(ipCheck?.passed, false);
  assert.ok(ipCheck?.findings.some(f => f.matchedTerm === '末日特工队'));
  assert.ok(ipCheck?.findings.some(f => f.matchedTerm === 'Forbidden Source Title'));

  // 5. Provenance coverage violations: uncovered file, bad origin, tampered digest, dangling entry
  const provDir = path.join(sandbox, 'bad-prov');
  await createCleanProject(provDir);
  await writeFile(path.join(provDir, 'src/extra.js'), 'export const x = 42;\n');
  const badProv = JSON.parse(await readFile(path.join(provDir, 'provenance.json'), 'utf8'));
  badProv.files[0].origin = 'copied-template';
  badProv.files[1].sha256 = '0'.repeat(64);
  badProv.files.push({ path: 'src/ghost.js', category: 'code', origin: 'original-authored', license: 'MIT' });
  await writeFile(path.join(provDir, 'provenance.json'), JSON.stringify(badProv, null, 2));
  const provReport = await auditOriginalRemake({ targetDir: provDir, includeTemplates: false });
  const provCheck = provReport.checks.find(c => c.id === 'provenance-coverage');
  assert.equal(provCheck?.passed, false);
  assert.ok(provCheck?.findings.some(f => f.rule === 'uncovered-publishable-file'));
  assert.ok(provCheck?.findings.some(f => f.rule === 'invalid-provenance-origin'));
  assert.ok(provCheck?.findings.some(f => f.rule === 'provenance-sha256-mismatch'));
  assert.ok(provCheck?.findings.some(f => f.rule === 'dangling-provenance-entry'));

  // 6. JS AST structural clone (every identifier & literal renamed so SHA-256 differs, yet AST catches it)
  const astSourceDir = path.join(sandbox, 'ref-ast-source');
  await mkdir(astSourceDir, { recursive: true });
  const originalWaveLogic = `
export function computeEnemyWave(state, elapsedSec, difficultyTier) {
  const results = [];
  let budget = Math.floor(12 + elapsedSec * 1.4 + difficultyTier * 6);
  for (let idx = 0; idx < budget; idx++) {
    const angle = (idx / Math.max(1, budget)) * Math.PI * 2;
    const radius = 320 + (idx % 5) * 28;
    const kind = idx % 7 === 0 ? 'brute' : idx % 3 === 0 ? 'runner' : 'walker';
    const hp = kind === 'brute' ? 95 + difficultyTier * 22 : kind === 'runner' ? 28 + difficultyTier * 6 : 44 + difficultyTier * 9;
    const speed = kind === 'runner' ? 145 : kind === 'brute' ? 62 : 94;
    if (state.activeCount + results.length >= 160) {
      break;
    }
    results.push({
      id: 'unit-' + idx,
      x: state.playerX + Math.cos(angle) * radius,
      y: state.playerY + Math.sin(angle) * radius,
      kind,
      hp,
      maxHp: hp,
      speed,
      rewardXp: kind === 'brute' ? 18 : 5,
    });
  }
  return results;
}
`;
  const renamedCloneLogic = `
export function buildStarFleet(world, clockSeconds, stageRank) {
  const roster = [];
  let quota = Math.floor(24 + clockSeconds * 2.7 + stageRank * 11);
  for (let k = 0; k < quota; k++) {
    const theta = (k / Math.max(2, quota)) * Math.PI * 2;
    const dist = 480 + (k % 9) * 41;
    const role = k % 5 === 0 ? 'titan' : k % 2 === 0 ? 'dart' : 'drone';
    const shield = role === 'titan' ? 180 + stageRank * 35 : role === 'dart' ? 40 + stageRank * 8 : 70 + stageRank * 14;
    const velocity = role === 'dart' ? 210 : role === 'titan' ? 75 : 120;
    if (world.liveUnits + roster.length >= 220) {
      break;
    }
    roster.push({
      tag: 'bot-' + k,
      px: world.heroX + Math.cos(theta) * dist,
      py: world.heroY + Math.sin(theta) * dist,
      role,
      shield,
      capShield: shield,
      velocity,
      dropScore: role === 'titan' ? 30 : 9,
    });
  }
  return roster;
}
`;
  await writeFile(path.join(astSourceDir, 'wave-engine.js'), originalWaveLogic, 'utf8');

  const astDir = path.join(sandbox, 'bad-ast-clone');
  await createCleanProject(astDir);
  await writeFile(path.join(astDir, 'src/fleet.js'), renamedCloneLogic, 'utf8');
  const astProv = JSON.parse(await readFile(path.join(astDir, 'provenance.json'), 'utf8'));
  astProv.files.push({
    path: 'src/fleet.js',
    category: 'code',
    origin: 'original-authored',
    license: 'Proprietary-Creator-Original',
    sha256: sha256(renamedCloneLogic),
    notes: 'Supposedly original file that actually renamed template code',
  });
  await writeFile(path.join(astDir, 'provenance.json'), JSON.stringify(astProv, null, 2));

  const astReport = await auditOriginalRemake({
    targetDir: astDir,
    includeTemplates: false,
    sourceDir: astSourceDir,
  });
  assert.equal(astReport.passed, false);
  assert.equal(astReport.checks.find(c => c.id === 'sha256-dedup')?.passed, true, 'Renamed code must bypass SHA-256');
  const astCheck = astReport.checks.find(c => c.id === 'ast-code-similarity');
  assert.equal(astCheck?.passed, false);
  assert.ok(astCheck?.findings.some(f => f.rule === 'ast-structural-clone' && f.file === 'src/fleet.js'));
  assert.ok((astCheck?.metrics.maxOverlapPct ?? 0) >= 80, `Expected high AST overlap, got ${astCheck?.metrics.maxOverlapPct}`);

  // 7. Perceptual image dHash clone (resized & re-encoded JPEG from reference WebP — SHA-256 passes, dHash catches it)
  const sharpMod = await import('sharp').catch(() => null);
  if (sharpMod?.default) {
    const sharp = sharpMod.default;
    const cells = Array.from({ length: 64 }, (_, idx) => {
      const col = idx % 8;
      const row = Math.floor(idx / 8);
      const tone = ((col * 53 + row * 97 + (col ^ row) * 31) % 210) + 25;
      const hex = tone.toString(16).padStart(2, '0');
      const accent = ((col * 29 + row * 71) % 200) + 30;
      const aHex = accent.toString(16).padStart(2, '0');
      return `<rect x="${col * 75}" y="${row * 100}" width="75" height="100" fill="#${hex}${aHex}${(255 - tone).toString(16).padStart(2, '0')}"/>`;
    }).join('');
    const syntheticSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800">${cells}<circle cx="300" cy="400" r="140" fill="#f7b733" stroke="#101828" stroke-width="18"/></svg>`;
    const refCoverBuf = await sharp(Buffer.from(syntheticSvg)).webp({ quality: 90 }).toBuffer();
    const resizedJpgBuf = await sharp(refCoverBuf).resize(420, 560).jpeg({ quality: 72 }).toBuffer();

    const imgSourceDir = path.join(sandbox, 'ref-img-source');
    await mkdir(imgSourceDir, { recursive: true });
    await writeFile(path.join(imgSourceDir, 'template-cover.webp'), refCoverBuf);

    const imgDir = path.join(sandbox, 'bad-img-dhash');
    await createCleanProject(imgDir);
    await mkdir(path.join(imgDir, 'assets'), { recursive: true });
    await writeFile(path.join(imgDir, 'assets/recompressed-cover.jpg'), resizedJpgBuf);
    const imgProv = JSON.parse(await readFile(path.join(imgDir, 'provenance.json'), 'utf8'));
    imgProv.files.push({
      path: 'assets/recompressed-cover.jpg',
      category: 'art',
      origin: 'original-authored',
      license: 'Proprietary-Creator-Original',
      sha256: sha256(resizedJpgBuf),
      notes: 'Resized & re-encoded template cover disguised as new art',
    });
    await writeFile(path.join(imgDir, 'provenance.json'), JSON.stringify(imgProv, null, 2));

    const imgReport = await auditOriginalRemake({
      targetDir: imgDir,
      includeTemplates: false,
      sourceDir: imgSourceDir,
    });
    assert.equal(imgReport.passed, false);
    assert.equal(imgReport.checks.find(c => c.id === 'sha256-dedup')?.passed, true, 'Resized JPEG must bypass SHA-256');
    const imgCheck = imgReport.checks.find(c => c.id === 'image-perceptual-dedup');
    assert.equal(imgCheck?.passed, false);
    assert.ok(imgCheck?.findings.some(f => f.rule === 'image-perceptual-clone' && f.file === 'assets/recompressed-cover.jpg'));
  }

  // 8. Platform & store review readiness violations (>4 MiB, direct & indirect eval, new Function, document.write, stub UI, alert, raw emoji slop)
  const platformDir = path.join(sandbox, 'bad-platform');
  await createCleanProject(platformDir);
  const badRuntimeJs = `
// Comment mentioning eval("ignored") and TODO: ignored inside comment
export function runBadRuntime() {
  const a = (0, eval)("1 + 1");
  const fn = new Function("return 42");
  document.write("<div>bad</div>");
  const label = "商城敬请期待";
  const sloppySprites = ["🍎", "🍊", "🍋", "🍇", "🍓"];
  alert("blocked dialog");
  return a + fn() + label.length + sloppySprites.length;
}
`;
  const hugeBlob = Buffer.alloc(4 * 1024 * 1024 + 64 * 1024, 0x41);
  await writeFile(path.join(platformDir, 'src/main.js'), badRuntimeJs, 'utf8');
  await mkdir(path.join(platformDir, 'assets'), { recursive: true });
  await writeFile(path.join(platformDir, 'assets/oversized.bin'), hugeBlob);
  const platformReport = await auditOriginalRemake({ targetDir: platformDir, includeTemplates: false });
  const platformCheck = platformReport.checks.find(c => c.id === 'platform-review-readiness');
  assert.equal(platformCheck?.passed, false);
  assert.equal(platformCheck?.metrics.within4MbBudget, false);
  for (const expectedRule of [
    'exceeds-4mb-minigame-budget',
    'forbidden-eval',
    'forbidden-new-function',
    'forbidden-document-write',
    'stub-ui-placeholder',
    'blocking-browser-alert',
    'raw-emoji-sprite-slop',
  ]) {
    assert.ok(
      platformCheck?.findings.some(f => f.rule === expectedRule),
      `Expected platform-review-readiness rule "${expectedRule}" to fire`,
    );
  }

  // 8b. Large minified non-vendor bundle (> 60 KB single line) caught by Check 1 even without .part0
  const minDir = path.join(sandbox, 'bad-minified');
  await createCleanProject(minDir);
  const minifiedPayload = 'var a=0;' + 'function f(x){return x+1;}'.repeat(2800) + '\n';
  await writeFile(path.join(minDir, 'src/bundle.js'), minifiedPayload, 'utf8');
  const minReport = await auditOriginalRemake({ targetDir: minDir, includeTemplates: false });
  const minEngineCheck = minReport.checks.find(c => c.id === 'engine-compile-residue');
  assert.equal(minEngineCheck?.passed, false);
  assert.ok(minEngineCheck?.findings.some(f => f.rule === 'minified-non-vendor-bundle' && f.file === 'src/bundle.js'));

  // 8c. Sharded reference .part0.js + .part1.js reassembled & matched by Check 6 AST
  const shardedSourceDir = path.join(sandbox, 'ref-sharded-ast');
  await mkdir(shardedSourceDir, { recursive: true });
  const splitIdx = Math.floor(originalWaveLogic.length / 2);
  await writeFile(path.join(shardedSourceDir, 'app.part0.js'), originalWaveLogic.slice(0, splitIdx), 'utf8');
  await writeFile(path.join(shardedSourceDir, 'app.part1.js'), originalWaveLogic.slice(splitIdx), 'utf8');
  const shardedAstReport = await auditOriginalRemake({
    targetDir: astDir,
    includeTemplates: false,
    sourceDir: shardedSourceDir,
  });
  assert.equal(shardedAstReport.checks.find(c => c.id === 'ast-code-similarity')?.passed, false);

  // Verify commented-out eval/TODO + dev serve.mjs do NOT false-positive in a clean project
  const commentOnlyDir = path.join(sandbox, 'clean-comments-only');
  await createCleanProject(commentOnlyDir);
  await writeFile(path.join(commentOnlyDir, 'serve.mjs'), 'import http from "node:http";\n// dev server excluded from client provenance\n', 'utf8');
  const safeCommentJs = '// Never use eval("x") or new Function("x") or TODO: placeholders in production\nexport function safe() { return 1; }\n';
  await writeFile(path.join(commentOnlyDir, 'src/main.js'), safeCommentJs, 'utf8');
  const safeProv = JSON.parse(await readFile(path.join(commentOnlyDir, 'provenance.json'), 'utf8'));
  safeProv.files.find((f: { path: string }) => f.path === 'src/main.js').sha256 = sha256(safeCommentJs);
  await writeFile(path.join(commentOnlyDir, 'provenance.json'), JSON.stringify(safeProv, null, 2));
  const safeCommentReport = await auditOriginalRemake({ targetDir: commentOnlyDir, includeTemplates: false });
  assert.equal(safeCommentReport.passed, true, JSON.stringify(safeCommentReport.checks.filter(c => !c.passed), null, 2));
  assert.equal(safeCommentReport.checks.find(c => c.id === 'platform-review-readiness')?.passed, true);

  // 8e. Strictly non-entity HUD toggle icons (mute, lock, replay, check/cross) must not false-positive raw-emoji-sprite-slop,
  // while trophy/medal emojis used as board tiles/sprites MUST still fail.
  const uiGlyphOnlyDir = path.join(sandbox, 'ui-glyph-controls-only');
  await createCleanProject(uiGlyphOnlyDir);
  await writeFile(
    path.join(uiGlyphOnlyDir, 'src/hud.js'),
    'export const CONTROLS = { mute: "🔇", sound: "🔊", lock: "🔒", retry: "🔁", ok: "✅", close: "❌" };\n',
    'utf8',
  );
  const uiGlyphReport = await auditOriginalRemake({
    targetDir: uiGlyphOnlyDir,
    includeTemplates: false,
    triage: true,
    disableImageDHash: true,
  });
  const uiGlyphPlatform = uiGlyphReport.checks.find(c => c.id === 'platform-review-readiness');
  assert.equal(uiGlyphPlatform?.passed, true, 'Standard HUD toggle symbols should not trip raw-emoji-sprite-slop');

  const medalTileDir = path.join(sandbox, 'medal-emoji-tiles');
  await createCleanProject(medalTileDir);
  await writeFile(
    path.join(medalTileDir, 'src/board.js'),
    'export const TILES = ["🏆", "🥇", "🥈", "🥉"];\nexport function draw(ctx) { TILES.forEach((t, i) => ctx.fillText(t, i * 32, 32)); }\n',
    'utf8',
  );
  const medalTileReport = await auditOriginalRemake({
    targetDir: medalTileDir,
    includeTemplates: false,
    triage: true,
    disableImageDHash: true,
  });
  const medalTilePlatform = medalTileReport.checks.find(c => c.id === 'platform-review-readiness');
  assert.equal(medalTilePlatform?.passed, false, 'Trophy/medal emojis used as tiles must still trigger raw-emoji-sprite-slop');
  assert.ok(medalTilePlatform?.findings.some(f => f.rule === 'raw-emoji-sprite-slop'));

  // Verify --refresh-hashes updates declared entry sha256 cleanly and does NOT approve undeclared files
  await writeFile(path.join(commentOnlyDir, 'src/main.js'), safeCommentJs + 'export const v = 2;\n', 'utf8');
  const refreshRun = spawnSync(process.execPath, [auditScript, commentOnlyDir, '--no-templates', '--refresh-hashes'], { encoding: 'utf8' });
  assert.equal(refreshRun.status, 0, refreshRun.stderr || refreshRun.stdout);
  assert.match(refreshRun.stdout, /Refreshed sha256 on 1\/3/);

  // 9. CLI exit codes (0 for PASS, 1 for FAIL) + Markdown/JSON output generation + skipped dHash reporting
  const cleanCliDir = path.join(sandbox, 'cli-clean');
  await createCleanProject(cleanCliDir);
  const skipReport = await auditOriginalRemake({
    targetDir: cleanCliDir,
    includeTemplates: false,
    disableImageDHash: true,
  });
  assert.equal(skipReport.summary.checksSkipped, 1);
  assert.equal(skipReport.summary.checksPassed, 7);
  assert.match(renderAuditMarkdown(skipReport), /SKIPPED/);
  const outMd = path.join(sandbox, 'cli-clean-audit.md');
  const outJson = path.join(sandbox, 'cli-clean-audit.json');
  const passRun = spawnSync(process.execPath, [auditScript, cleanCliDir, '--no-templates', '--out-md', outMd, '--out-json', outJson], { encoding: 'utf8' });
  assert.equal(passRun.status, 0, passRun.stderr || passRun.stdout);
  assert.match(await readFile(outMd, 'utf8'), /PASS — 全部 8 项原创商业重制自查通过/);
  assert.equal(JSON.parse(await readFile(outJson, 'utf8')).passed, true);

  const failRun = spawnSync(process.execPath, [auditScript, engineDir, '--no-templates'], { encoding: 'utf8' });
  assert.equal(failRun.status, 1);
  assert.match(failRun.stdout, /FAIL/);
});

async function createFullChinaStoreFixture(dir: string) {
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await mkdir(path.join(dir, 'design'), { recursive: true });
  await mkdir(path.join(dir, 'wechat-minigame/images'), { recursive: true });

  const sharpMod = await import('sharp').catch(() => null);
  const coverSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1b1442"/><stop offset="100%" stop-color="#3a1c5c"/></linearGradient></defs>
    <rect width="768" height="1024" fill="url(#sky)"/>
    <circle cx="384" cy="590" r="190" fill="#ffbe55"/>
    <circle cx="330" cy="560" r="24" fill="#1b1442"/>
    <circle cx="438" cy="560" r="24" fill="#1b1442"/>
    <path d="M 330 650 Q 384 695 438 650" stroke="#1b1442" stroke-width="14" fill="none"/>
  </svg>`;
  const coverBuf = sharpMod?.default
    ? await sharpMod.default(Buffer.from(coverSvg)).webp({ quality: 88 }).toBuffer()
    : Buffer.from(coverSvg, 'utf8');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>星穹喵导士</title>
  <link rel="stylesheet" href="./style.css">
</head>
<body>
  <canvas id="game" width="390" height="844"></canvas>
  <section id="title-overlay">
    <h1>星穹喵导士</h1>
    <button id="cadpa-badge" type="button">8+</button>
    <div id="cadpa-modal" hidden>
      <h2>适龄提示说明</h2>
      <p>本游戏适用于年满8周岁及以上的用户，建议未成年人在家长监护下使用游戏产品。</p>
    </div>
    <button id="start" type="button">开始游戏</button>
    <footer>
      <strong>健康游戏忠告</strong>
      <p>抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。</p>
    </footer>
  </section>
  <script type="module" src="./src/main.js"></script>
</body>
</html>
`;

  const css = `body { margin: 0; font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #14122b; color: #f6f8ff; }\n#game { display: block; margin: 0 auto; }\n`;

  const configLines = [
    'export const TITLE_ZH = "星穹喵导士";',
    'export const HEALTH_NOTICE_TITLE = "健康游戏忠告";',
    'export const HEALTH_NOTICE_LINES = ["抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。", "适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。"];',
    'export const CADPA_INFO = { badge: "8+", text: "本游戏适用于年满8周岁及以上的用户，不含实名付费及陌生人社交。" };',
    'export const STAGE_TABLE = [',
    ...Array.from({ length: 180 }, (_, idx) => `  { wave: ${idx + 1}, speed: ${(1.2 + idx * 0.02).toFixed(2)}, reward: ${10 + idx * 3}, label: "星潮第${idx + 1}波" },`),
    '];',
  ].join('\n') + '\n';

  const engineLines = [
    'import { STAGE_TABLE } from "./config.js";',
    'export function createSession() {',
    '  return { phase: "title", score: 0, wave: 1, hp: 100, paused: false, entities: [] };',
    '}',
    'export function stepSession(state, dt) {',
    '  if (state.paused || state.phase !== "playing") return state;',
    '  const spec = STAGE_TABLE[(state.wave - 1) % STAGE_TABLE.length];',
    '  state.score += Math.round(spec.reward * dt);',
    '  return state;',
    '}',
    ...Array.from({ length: 40 }, (_, i) => `export function computeOrbArc${i}(t) { return Math.sin(t + ${i} * 0.15) * ${12 + i}; }`),
  ].join('\n') + '\n';

  const mainLines = [
    'import { createSession, stepSession } from "./engine.js";',
    'import { HEALTH_NOTICE_TITLE, CADPA_INFO } from "./config.js";',
    'export function bootStarlightGame() {',
    '  const session = createSession();',
    '  session.phase = "playing";',
    '  stepSession(session, 0.5);',
    '  return { session, notice: HEALTH_NOTICE_TITLE, rating: CADPA_INFO.badge };',
    '}',
    'if (typeof window !== "undefined") {',
    '  window.__omGame = {',
    '    getState: () => ({ phase: "ready", score: 0 }),',
    '    getStats: () => ({ fps: 60, entities: 1 }),',
    '    sendAction: () => {},',
    '    runSelfTests: () => ({ ok: true }),',
    '  };',
    '}',
  ].join('\n') + '\n';

  const gameJson = JSON.stringify({
    id: 'starlight-fixture',
    title: 'Astral Paw Fixture',
    description: 'Clean-room original arcade action fixture.',
    controls: '拖动屏幕移动角色自动施法。',
    remakeMethod: 'clean-room-original-remake',
    source: 'mine',
    status: 'ready',
    i18n: {
      'zh-CN': {
        title: '星穹喵导士',
        description: '原创独立构建的星穹奇幻弹幕动作测试工程。',
        controls: '单指滑动或方向键操控角色走位，自动施法抵御星潮。',
      },
    },
  }, null, 2) + '\n';

  const wxGameJs = `// DOM-free WeChat Mini Game runtime fixture
const winInfo = wx.getWindowInfo ? wx.getWindowInfo() : { windowWidth: 390, windowHeight: 844, pixelRatio: 2 };
const capsule = wx.getMenuButtonBoundingClientRect();
const canvas = wx.createCanvas();
const ctx = canvas.getContext('2d');
const NOTICE_TITLE = '健康游戏忠告';
const NOTICE_LINES = ['抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。', '适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。'];
const CADPA_BADGE = '8+';
const CADPA_DESC = '适龄提示说明：本游戏适用于年满8周岁及以上用户。';
let paused = false;
let audioSuspended = false;
const heroImg = wx.createImage();
heroImg.src = 'images/cover.webp';
function isImageReady(img) {
  return Boolean(img && (img.naturalWidth || img.width) > 0 && img.complete !== false);
}
wx.onHide(() => { paused = true; audioSuspended = true; });
wx.onShow(() => { audioSuspended = false; });
wx.onAudioInterruptionBegin(() => { audioSuspended = true; paused = true; });
wx.onAudioInterruptionEnd(() => { audioSuspended = false; });
function renderSplashFrame() {
  ctx.fillStyle = '#14122b';
  ctx.fillRect(0, 0, winInfo.windowWidth, winInfo.windowHeight);
  if (isImageReady(heroImg)) ctx.drawImage(heroImg, 40, capsule.bottom + 16, 120, 120);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(NOTICE_TITLE + ' ' + CADPA_BADGE, 20, winInfo.windowHeight - 48);
  ctx.fillText(NOTICE_LINES.join(''), 20, winInfo.windowHeight - 28);
  ctx.fillText(CADPA_DESC, 20, winInfo.windowHeight - 10);
}
renderSplashFrame();
`;

  const wxGameJson = JSON.stringify({ deviceOrientation: 'portrait', showStatusBar: false }, null, 2) + '\n';
  const mockWxTestJs = `const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const targetPath = process.argv[2] || path.join(__dirname, 'game.js');
const code = fs.readFileSync(targetPath, 'utf8');
let drawImageCalls = 0;
const fakeCtx = { fillStyle: '', fillRect() {}, fillText() {}, drawImage() { drawImageCalls++; } };
const wx = {
  getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }),
  getMenuButtonBoundingClientRect: () => ({ top: 44, bottom: 76, left: 290, right: 378, width: 88, height: 32 }),
  createCanvas: () => ({ width: 390, height: 844, getContext: () => fakeCtx }),
  createImage: () => ({ width: 128, height: 128, src: '' }),
  onHide() {},
  onShow() {},
  onAudioInterruptionBegin() {},
  onAudioInterruptionEnd() {},
};
vm.runInNewContext(code, { wx, Math, Date, JSON, console, setTimeout, clearTimeout });
if (drawImageCalls < 1) throw new Error('Expected strict WXImage drawImage to run');
console.log('PASS mock-wx-test drawImageCalls=' + drawImageCalls);
`;

  const textFiles: Record<string, { content: string; category: string; notes: string }> = {
    'index.html': { content: html, category: 'code', notes: 'China store compliant HTML entry shell' },
    'style.css': { content: css, category: 'code', notes: 'System-safe stylesheet' },
    'game.json': { content: gameJson, category: 'data', notes: 'Localized game metadata' },
    'src/config.js': { content: configLines, category: 'code', notes: 'Stage balance & compliance copy' },
    'src/engine.js': { content: engineLines, category: 'code', notes: 'Pure simulation module' },
    'src/main.js': { content: mainLines, category: 'code', notes: 'Runtime entry & self-test hook' },
    'wechat-minigame/game.js': { content: wxGameJs, category: 'code', notes: 'DOM-free WeChat runtime' },
    'wechat-minigame/game.json': { content: wxGameJson, category: 'data', notes: 'WeChat Mini Game config' },
    'wechat-minigame/mock-wx-test.js': { content: mockWxTestJs, category: 'code', notes: 'Strict WXImage sandbox smoke test' },
  };

  const provenanceFiles = [];
  for (const [rel, item] of Object.entries(textFiles)) {
    await writeFile(path.join(dir, rel), item.content, 'utf8');
    if (rel === 'game.json' || rel.startsWith('wechat-minigame/')) continue;
    provenanceFiles.push({
      path: rel,
      category: item.category,
      origin: 'original-authored',
      license: 'Proprietary-Creator-Original',
      authorOrTool: 'Clean-room scratch authorship',
      sha256: sha256(item.content),
      notes: item.notes,
    });
  }

  for (const imgRel of ['assets/cover.webp', 'wechat-minigame/images/cover.webp']) {
    await writeFile(path.join(dir, imgRel), coverBuf);
    if (imgRel.startsWith('wechat-minigame/')) continue;
    provenanceFiles.push({
      path: imgRel,
      category: 'art',
      origin: 'original-generated-ai',
      license: 'Proprietary-Creator-Original',
      authorOrTool: 'Synthetic unit-test cover',
      sha256: sha256(coverBuf),
      notes: 'Original non-template cover artwork',
    });
  }

  const provenance = {
    schemaVersion: 1,
    project: {
      id: 'starlight-fixture',
      title: 'Astral Paw Fixture',
      titleZh: '星穹喵导士',
      remakeMethod: 'clean-room-original-remake',
    },
    fonts: [{ family: 'system-ui', type: 'system-safe', license: 'OS-provided system font stack' }],
    files: provenanceFiles,
  };
  await writeFile(path.join(dir, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n', 'utf8');
}

test('full China Store + DOM-free WeChat clean-room fixture passes all 9 checks', async t => {
  const fixtureDir = await mkdtemp(path.join(tmpdir(), 'om-china-store-pass-'));
  t.after(() => rm(fixtureDir, { recursive: true, force: true }));
  await createFullChinaStoreFixture(fixtureDir);

  const report = await auditOriginalRemake({
    targetDir: fixtureDir,
    includeTemplates: true,
    chinaStore: true,
  });
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.passed, true, JSON.stringify(report.checks.filter(c => !c.passed), null, 2));
  assert.equal(report.summary.checksTotal, 9);
  assert.equal(report.summary.checksPassed, 9);
  assert.equal(report.summary.totalFindings, 0);
  const prov = report.checks.find(c => c.id === 'provenance-coverage');
  assert.equal(prov?.metrics.coveragePercent, 100);
  const ast = report.checks.find(c => c.id === 'ast-code-similarity');
  assert.equal(ast?.passed, true);
  const dhash = report.checks.find(c => c.id === 'image-perceptual-dedup');
  assert.equal(dhash?.passed, true);
  const platform = report.checks.find(c => c.id === 'platform-review-readiness');
  assert.equal(platform?.passed, true);
  assert.equal(platform?.metrics.within4MbBudget, true);
  const china = report.checks.find(c => c.id === 'china-store-readiness');
  assert.equal(china?.passed, true);
  assert.equal(china?.metrics.hasHealthNoticeTitle, true);
  assert.equal(china?.metrics.hasHealthNotice48, true);
  assert.equal(china?.metrics.hasCadpaBadgeAndModal, true);
  assert.equal(china?.metrics.wechatChecked, true);
});

test('negative verification: --china-store catches missing Health Notice, CADPA badge, forbidden currency/inducement copy, and WeChat audio lifecycle gaps', async t => {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'om-china-store-neg-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));

  await createCleanProject(sandbox);
  await writeFile(
    path.join(sandbox, 'src/main.js'),
    'export const promo = "充值 ￥68 分享到群免费领红包";\n',
    'utf8',
  );
  await mkdir(path.join(sandbox, 'wechat-minigame'), { recursive: true });
  await writeFile(path.join(sandbox, 'wechat-minigame/game.js'), 'wx.createCanvas();\n', 'utf8');
  await writeFile(path.join(sandbox, 'wechat-minigame/game.json'), '{}\n', 'utf8');

  const report = await auditOriginalRemake({
    targetDir: sandbox,
    includeTemplates: false,
    chinaStore: true,
  });
  const china = report.checks.find(c => c.id === 'china-store-readiness');
  assert.equal(china?.passed, false);
  for (const expected of [
    'missing-health-game-notice',
    'missing-cadpa-age-rating',
    'forbidden-real-currency-symbol',
    'forbidden-inducement-copy',
    'wechat-invalid-game-json',
    'wechat-missing-capsule-safe-area',
    'wechat-missing-hide-show-lifecycle',
    'wechat-missing-audio-interruption',
    'wechat-missing-splash-compliance',
  ]) {
    assert.ok(
      china?.findings.some(f => f.rule === expected),
      `Expected china-store-readiness rule "${expected}" to fire`,
    );
  }
});

test('auditOriginalRemake hardens ZIP security, closes blind spots, eliminates .alert()/.eval()/vendor false positives, and supports --triage', async t => {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'om-review-edge-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));

  // 1. Backslash path traversal inside ZIP archive must be rejected
  const traversalZip = zip([{ name: '..\\..\\evil.js', data: Buffer.from('bad', 'utf8') }]);
  assert.throws(() => readZipArchive(traversalZip), /unsafe traversal path/);

  // 2. Nested font license notice (assets/fonts/OFL.txt), regex '$1_clean', object methods (.alert/.eval),
  //    Canvas-rendered Chinese UI, and MIT vendored three.module.min.js matching a template vendor file must ALL PASS
  const templatesDir = path.join(sandbox, 'templates');
  await mkdir(path.join(templatesDir, 'tpl-3d/vendor'), { recursive: true });
  const threeMinContent = '// https://threejs.org MIT License\nexport const THREE_VERSION = "0.183.2-clean-vendor-payload-1234567890";\n';
  await writeFile(path.join(templatesDir, 'tpl-3d/vendor/three.module.min.js'), threeMinContent, 'utf8');

  const projectDir = path.join(sandbox, 'canvas-cn-project');
  await mkdir(path.join(projectDir, 'src'), { recursive: true });
  await mkdir(path.join(projectDir, 'assets/fonts'), { recursive: true });
  await mkdir(path.join(projectDir, 'vendor'), { recursive: true });

  const canvasHtml = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>星海冲刺</title></head><body><canvas id="game" width="390" height="844"></canvas><script type="module" src="./src/main.js"></script></body></html>\n';
  const canvasMainJs = [
    '// Reference comment with https://example.com should not trigger external URL failure',
    'const canvas = document.getElementById("game");',
    'const ctx = canvas.getContext("2d");',
    'const enemy = { alert(msg) { return msg; } };',
    'const shader = { eval(v) { return v * 2; } };',
    'export function sanitizeLabel(input) {',
    '  enemy.alert("spotted");',
    '  shader.eval(4);',
    '  return input.replace(/(p)/, "$1_clean").replace(/(a)(b)/, "$2-$1");',
    '}',
    'const UI_TEXT = {',
    '  title: "星海冲刺",',
    '  play: "开始冒险",',
    '  noticeTitle: "健康游戏忠告",',
    '  noticeBody: "抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。",',
    '  cadpaBadge: "8+",',
    '  cadpaDesc: "适龄提示说明：本游戏适用于年满8周岁及以上的用户，不含充值及外链。",',
    '};',
    'export function renderCanvasUi() {',
    '  ctx.fillText(UI_TEXT.title, 20, 40);',
    '  ctx.fillText(UI_TEXT.play, 20, 90);',
    '  ctx.fillText(UI_TEXT.noticeTitle, 20, 740);',
    '  ctx.fillText(UI_TEXT.noticeBody, 20, 770);',
    '  ctx.fillText(UI_TEXT.cadpaBadge + UI_TEXT.cadpaDesc, 20, 810);',
    '}',
  ].join('\n') + '\n';
  const nestedFontBuf = Buffer.from('wOF2-nested-font-bytes', 'utf8');
  const nestedOflText = 'SIL Open Font License Version 1.1\n';

  await writeFile(path.join(projectDir, 'index.html'), canvasHtml, 'utf8');
  await writeFile(path.join(projectDir, 'src/main.js'), canvasMainJs, 'utf8');
  await writeFile(path.join(projectDir, 'vendor/three.module.min.js'), threeMinContent, 'utf8');

  // Without provenance.json (using system fonts): --triage mode passes Green cleanly and exposes server fileDigests
  const triageReport = await auditOriginalRemake({
    targetDir: projectDir,
    templatesRoot: templatesDir,
    includeTemplates: true,
    chinaStore: true,
    triage: true,
  });
  assert.equal(triageReport.passed, true, JSON.stringify(triageReport.checks.filter(c => !c.passed), null, 2));
  assert.equal(triageReport.fileDigests['src/main.js'], sha256(canvasMainJs));

  // Add nested OFL font + notice (2 levels deep, no root LICENSE)
  await writeFile(path.join(projectDir, 'assets/fonts/demo.woff2'), nestedFontBuf);
  await writeFile(path.join(projectDir, 'assets/fonts/OFL.txt'), nestedOflText, 'utf8');

  // Omitting sha256 in provenance.json must FAIL (no digest bypass)
  await writeFile(
    path.join(projectDir, 'provenance.json'),
    JSON.stringify({
      schemaVersion: 1,
      project: { id: 'canvas-cn-test', title: 'Star Dash', titleZh: '星海冲刺', remakeMethod: 'clean-room-original-remake' },
      fonts: [{ family: 'DemoOFL', type: 'open-source-licensed', license: 'SIL OFL 1.1', file: 'assets/fonts/demo.woff2' }],
      files: [
        { path: 'index.html', category: 'code', origin: 'original-authored', license: 'Proprietary-Creator-Original', notes: 'missing sha256' },
        { path: 'src/main.js', category: 'code', origin: 'original-authored', license: 'Proprietary-Creator-Original', sha256: sha256(canvasMainJs) },
        { path: 'assets/fonts/demo.woff2', category: 'font', origin: 'open-source-licensed', license: 'SIL OFL 1.1', sha256: sha256(nestedFontBuf) },
        { path: 'assets/fonts/OFL.txt', category: 'data', origin: 'open-source-licensed', license: 'SIL OFL 1.1', sha256: sha256(nestedOflText) },
        { path: 'vendor/three.module.min.js', category: 'code', origin: 'open-source-licensed', license: 'MIT', sha256: sha256(threeMinContent) },
      ],
    }, null, 2) + '\n',
    'utf8',
  );
  const missingShaReport = await auditOriginalRemake({
    targetDir: projectDir,
    templatesRoot: templatesDir,
    includeTemplates: true,
    chinaStore: true,
  });
  assert.equal(missingShaReport.passed, false);
  assert.ok(missingShaReport.checks.find(c => c.id === 'provenance-coverage')?.findings.some(f => f.rule === 'missing-provenance-sha256'));

  // With valid sha256 on all files: strict 9/9 PASS (including vendor/three.module.min.js!)
  await writeFile(
    path.join(projectDir, 'provenance.json'),
    JSON.stringify({
      schemaVersion: 1,
      project: { id: 'canvas-cn-test', title: 'Star Dash', titleZh: '星海冲刺', remakeMethod: 'clean-room-original-remake' },
      fonts: [{ family: 'DemoOFL', type: 'open-source-licensed', license: 'SIL OFL 1.1', file: 'assets/fonts/demo.woff2' }],
      files: [
        { path: 'index.html', category: 'code', origin: 'original-authored', license: 'Proprietary-Creator-Original', sha256: sha256(canvasHtml) },
        { path: 'src/main.js', category: 'code', origin: 'original-authored', license: 'Proprietary-Creator-Original', sha256: sha256(canvasMainJs) },
        { path: 'assets/fonts/demo.woff2', category: 'font', origin: 'open-source-licensed', license: 'SIL OFL 1.1', sha256: sha256(nestedFontBuf) },
        { path: 'assets/fonts/OFL.txt', category: 'data', origin: 'open-source-licensed', license: 'SIL OFL 1.1', sha256: sha256(nestedOflText) },
        { path: 'vendor/three.module.min.js', category: 'code', origin: 'open-source-licensed', license: 'MIT', sha256: sha256(threeMinContent) },
      ],
    }, null, 2) + '\n',
    'utf8',
  );
  const passReport = await auditOriginalRemake({
    targetDir: projectDir,
    templatesRoot: templatesDir,
    includeTemplates: true,
    chinaStore: true,
  });
  assert.equal(passReport.passed, true, JSON.stringify(passReport.checks.filter(c => !c.passed), null, 2));

  // WeChat Pillar 9 comment bypass must FAIL (keywords inside JS comments cannot satisfy lifecycle/notice checks)
  await mkdir(path.join(projectDir, 'wechat-minigame'), { recursive: true });
  await writeFile(path.join(projectDir, 'wechat-minigame/game.json'), '{"deviceOrientation":"portrait"}\n', 'utf8');
  await writeFile(
    path.join(projectDir, 'wechat-minigame/game.js'),
    '// getMenuButtonBoundingClientRect onHide onShow onAudioInterruptionBegin onAudioInterruptionEnd 健康游戏忠告 适龄提示 抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。\nwx.createCanvas();\n',
    'utf8',
  );
  const wxBypassReport = await auditOriginalRemake({
    targetDir: projectDir,
    includeTemplates: false,
    chinaStore: true,
  });
  const wxChina = wxBypassReport.checks.find(c => c.id === 'china-store-readiness');
  assert.equal(wxChina?.passed, false);
  assert.ok(wxChina?.findings.some(f => f.rule === 'wechat-missing-capsule-safe-area'));
  assert.ok(wxChina?.findings.some(f => f.rule === 'wechat-missing-hide-show-lifecycle'));

  // Positive check: actual USD decimal price ($4.99) still fires forbidden-real-currency-symbol
  await writeFile(path.join(projectDir, 'src/main.js'), canvasMainJs + 'export const iapLabel = "Starter Pack $4.99";\n', 'utf8');
  const usdReport = await auditOriginalRemake({
    targetDir: projectDir,
    includeTemplates: false,
    chinaStore: true,
    triage: true,
  });
  const usdChina = usdReport.checks.find(c => c.id === 'china-store-readiness');
  assert.equal(usdChina?.passed, false);
  assert.ok(usdChina?.findings.some(f => f.rule === 'forbidden-real-currency-symbol'));

  // CLI exit code blocks when required pillar is skipped unless --allow-skipped is passed
  const skippedCli = spawnSync(process.execPath, [auditScript, projectDir, '--no-templates', '--no-image-dhash'], { encoding: 'utf8' });
  assert.equal(skippedCli.status, 1);
  assert.match(skippedCli.stderr + skippedCli.stdout, /skipped/i);
});

test('GameProjects.complianceAudit & MCP motion_game_compliance_audit scope China checks cleanly and return server fileDigests', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'om-compliance-api-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const templatesDir = path.join(workspace, 'templates');
  await mkdir(templatesDir, { recursive: true });
  const service = new GameProjects(workspace, templatesDir);

  // 1. English scratch game ("Neon Pong") is CLEAN on default publish audit (chinaStore: false),
  //    and ONLY flags needs-compliance when China store channel explicitly passes chinaStore: true!
  const englishGame = await service.create({
    prompt: 'Neon Pong arcade',
    genre: 'casual',
    style: null,
    setting: null,
    multiplayer: false,
    orientation: 'landscape',
  });
  await service.write(englishGame.game.id, [
    {
      path: 'index.html',
      content: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Neon Pong</title></head><body><button id="start" type="button">Play</button><canvas id="game"></canvas><script type="module" src="./src/main.js"></script></body></html>',
    },
    {
      path: 'src/main.js',
      content: 'export function start() { return "ready"; }\n',
    },
  ]);
  const defaultEnglishAudit = await service.complianceAudit(englishGame.game.id);
  assert.equal(defaultEnglishAudit.status, 'clean');
  assert.equal(defaultEnglishAudit.passed, true);

  const chinaEnglishAudit = await service.complianceAudit(englishGame.game.id, { chinaStore: true });
  assert.equal(chinaEnglishAudit.status, 'needs-compliance');
  assert.equal(chinaEnglishAudit.passed, false);
  assert.ok(chinaEnglishAudit.reasons.includes('missing-health-game-notice'));

  // 2. Clean scratch game WITH China store compliance passes BOTH default and chinaStore: true
  const chinaCleanGame = await service.create({
    prompt: '原创小游戏',
    genre: 'casual',
    style: null,
    setting: null,
    multiplayer: false,
    orientation: 'portrait',
  });
  const chinaCleanHtml = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>清茶叠叠</title></head><body><h1>清茶叠叠</h1><button id="cadpa" type="button">8+</button><div id="cadpa-modal">适龄提示说明：本游戏适用于年满8周岁及以上的用户。</div><footer><strong>健康游戏忠告</strong><p>抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。</p></footer><canvas id="game"></canvas><script type="module" src="./src/main.js"></script></body></html>';
  const chinaCleanJs = 'export function start() { return "开始游戏"; }\n';
  await service.write(chinaCleanGame.game.id, [
    { path: 'index.html', content: chinaCleanHtml },
    { path: 'src/main.js', content: chinaCleanJs },
  ]);
  const chinaPassAudit = await service.complianceAudit(chinaCleanGame.game.id, { chinaStore: true });
  assert.equal(chinaPassAudit.status, 'clean');
  assert.equal(chinaPassAudit.passed, true);

  // 3. Server-side MCP tool motion_game_compliance_audit works end-to-end without shell access
  const mcpTriage = await dispatchGameTool('motion_game_compliance_audit', {
    id: chinaCleanGame.game.id,
    chinaStore: true,
    triage: true,
    includeTemplates: false,
  }, workspace) as {
    passed: boolean;
    status: string;
    fileDigests: Record<string, string>;
    markdownReport?: string;
  };
  assert.equal(mcpTriage.status, 'clean');
  assert.equal(mcpTriage.passed, true);
  assert.equal('game.json' in mcpTriage.fileDigests, false, 'Studio internal root game.json must stay excluded from publishable fileDigests');
  assert.equal(mcpTriage.fileDigests['index.html'], sha256(chinaCleanHtml));
  assert.equal(mcpTriage.fileDigests['src/main.js'], sha256(chinaCleanJs));
  assert.match(mcpTriage.markdownReport ?? '', /健康游戏忠告|中国区平台|Clean-Room/);

  // 3b. Zero-shell provenance round-trip: Agent writes provenance.json purely from server fileDigests,
  //     then setStatus('ready') mutates root game.json — strict non-triage audit must still PASS 9/9!
  const provenanceFiles = Object.entries(mcpTriage.fileDigests).map(([rel, digest]) => ({
    path: rel,
    category: rel.endsWith('.svg') ? 'art' : 'code',
    origin: 'original-authored',
    license: 'Proprietary-Creator-Original',
    authorOrTool: 'Clean-room scratch authorship',
    sha256: digest,
  }));
  await service.write(chinaCleanGame.game.id, [
    {
      path: 'provenance.json',
      content: JSON.stringify({
        schemaVersion: 1,
        project: { id: chinaCleanGame.game.id, title: '清茶叠叠' },
        fonts: [{ family: 'system-ui', type: 'system-safe', license: 'OS-provided system font stack' }],
        files: provenanceFiles,
      }, null, 2),
    },
    { path: 'COMMERCIAL_AUDIT.md', content: mcpTriage.markdownReport ?? '' },
  ]);
  await dispatchGameTool('motion_game_set_status', { id: chinaCleanGame.game.id, status: 'ready' }, workspace);
  const mcpStrict = await dispatchGameTool('motion_game_compliance_audit', {
    id: chinaCleanGame.game.id,
    chinaStore: true,
    includeTemplates: false,
  }, workspace) as { passed: boolean; status: string; summary: { checksPassed: number; checksFailed: number } };
  assert.equal(mcpStrict.passed, true, JSON.stringify(mcpStrict));
  assert.equal(mcpStrict.status, 'clean');
  assert.equal(mcpStrict.summary.checksPassed, 9);
  assert.equal(mcpStrict.summary.checksFailed, 0);

  // 4. Game with compiled Cocos template residue -> 'template-risk'
  const redGame = await service.create({
    prompt: '模板测试',
    genre: 'shooter',
    style: null,
    setting: null,
    multiplayer: false,
    orientation: 'portrait',
  });
  await service.write(redGame.game.id, [
    { path: 'index.html', content: '<!doctype html><html><body><canvas id="GameCanvas"></canvas></body></html>' },
    { path: 'cocos-js/cc.js', content: 'console.log("cocos");' },
  ]);
  const redAudit = await service.complianceAudit(redGame.game.id);
  assert.equal(redAudit.status, 'template-risk');
  assert.equal(redAudit.passed, false);
  assert.ok(redAudit.reasons.length > 0);
});
