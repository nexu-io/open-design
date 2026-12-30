import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { designCatalog, designLibraryRoot, resetDesignCatalogCache } from '../shared/design-catalog.ts';
import {
  DESIGN_XML_PREVIEW_CSP,
  designIsolatedSnapshotCsp,
  designMimeFor,
  designPreviewHeaders,
  isSandboxedXmlPreviewMime,
} from '../shared/design-catalog-http.ts';
import { designScenarios } from '../shared/design-project.ts';

const zhMentionsPath = fileURLToPath(new URL('../shared/design-mention-titles.zh-CN.json', import.meta.url));

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

test('design catalog resolves all scenarios, templates, systems, curated style skills and craft docs', () => {
  resetDesignCatalogCache();
  const catalog = designCatalog();

  const scenarios = catalog.scenarios();
  assert.equal(scenarios.length, designScenarios.length);
  for (const scenario of scenarios) {
    assert(scenario.guide.length > 200, `scenario ${scenario.id} should have a real guide`);
    assert(!/\$OD_BIN|\$OD_NODE_BIN|\$OD_PROJECT_DIR|od media generate|od tools live-artifacts/.test(scenario.guide),
      `scenario ${scenario.id} must not retain Open Design CLI invocations`);
  }

  const allTemplates = catalog.templates({ limit: 200 });
  assert(allTemplates.items.length >= 100, `expected >=100 templates, got ${allTemplates.items.length}`);
  const tplIds = new Set<string>();
  for (const summary of allTemplates.items) {
    assert(!tplIds.has(summary.id), `duplicate template id ${summary.id}`);
    tplIds.add(summary.id);
    const detail = catalog.template(summary.id);
    assert(detail, `template ${summary.id} should resolve`);
    assert(detail.files.includes(summary.entry), `template ${summary.id} missing entry ${summary.entry}`);
    const resolved = catalog.templateFile(summary.id, summary.entry);
    assert(resolved && existsSync(resolved), `templateFile failed for ${summary.id}/${summary.entry}`);
  }
  for (const scenario of designScenarios) {
    assert(catalog.templates({ scenario: scenario.id, limit: 1 }).items.length >= 1, `expected at least 1 template for scenario ${scenario.id}`);
  }
  assert.equal(catalog.templateFile(allTemplates.items[0].id, '../catalog.json'), null);

  const systems = catalog.systems();
  assert(systems.length >= 100, `expected >=100 design systems, got ${systems.length}`);
  const sysIds = new Set<string>();
  for (const summary of systems) {
    assert(!sysIds.has(summary.id), `duplicate system id ${summary.id}`);
    sysIds.add(summary.id);
    const detail = catalog.system(summary.id);
    assert(detail && detail.designMd.length > 50, `system ${summary.id} missing DESIGN.md`);
  }

  const skills = catalog.skills();
  assert.equal(skills.length, 115, `expected 115 curated design style & craft skills, got ${skills.length}`);
  const skillIds = new Set<string>();
  for (const summary of skills) {
    assert(!skillIds.has(summary.id), `duplicate skill id ${summary.id}`);
    skillIds.add(summary.id);
    const detail = catalog.skill(summary.id);
    assert(detail && detail.content.length > 200, `skill ${summary.id} missing substantive SKILL.md`);
  }

  const craft = catalog.craft();
  assert(craft.length >= 10, `expected >=10 craft guides, got ${craft.length}`);
  for (const doc of craft) {
    const body = catalog.craftDoc(doc.id);
    assert(body && body.length > 50, `craft doc ${doc.id} missing`);
  }
  assert.equal(catalog.craftDoc('../README'), null);
});

test('curated design skills maintain 100% directory parity, crisp descriptions, zero stubs, and zero retired CLI calls', () => {
  resetDesignCatalogCache();
  const catalog = designCatalog();
  const skills = catalog.skills();
  const skillIds = skills.map(item => item.id).sort();

  const onDiskDirs = readdirSync(path.join(designLibraryRoot, 'skills'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => entry.name)
    .sort();
  assert.deepEqual(onDiskDirs, skillIds, 'library/design/skills directories must match catalog.json 1-to-1');

  const removedOffDomainPatterns = /^(agent-browser|figma-|venice-|video-downloader|youtube-clipper|hatch-pet|pr-feedback-quality-gate|export-download-debugging|od-next-media-inputs|library-curator|output-skill|taste-skill-v1|writing-guidelines|web-clone|ui-ux-pro-max)$/;
  const retiredToolPattern = /\$OD_BIN|\$OD_NODE_BIN|\$OD_PROJECT_ID|\bod\s+(?:media|brand|tools|project|browser|export|daemon)\b|\bopenmotion_[a-z0-9_]+\b|OD_TOOL_TOKEN|\/api\/tools\/library/;

  for (const summary of skills) {
    assert(!removedOffDomainPatterns.test(summary.id), `off-domain or duplicate entry ${summary.id} must not remain in design skills catalog`);
    assert(summary.description.length >= 45, `skill ${summary.id} description is too short: "${summary.description}"`);
    assert(!/design skill\.$/i.test(summary.description), `skill ${summary.id} still has generic placeholder description`);
    assert(!/^\{'.*'\}$/.test(summary.description.trim()), `skill ${summary.id} has malformed serialized dict description`);
    assert(!summary.description.endsWith('...'), `skill ${summary.id} has truncated description`);
    assert.notEqual(summary.description.trim(), '>');
    assert.notEqual(summary.examplePrompt?.trim(), '|', `skill ${summary.id} must not retain literal YAML pipe examplePrompt`);

    const detail = catalog.skill(summary.id)!;
    assert(!detail.content.includes('This catalogue entry advertises the skill in OpenDesign'),
      `skill ${summary.id} must not be an unbundled upstream link stub`);
    assert(!detail.content.includes('Catalog-only '),
      `skill ${summary.id} must not be a catalog-only stub`);
    assert(!retiredToolPattern.test(detail.content),
      `skill ${summary.id} SKILL.md retains retired CLI or legacy tool references`);

    for (const ref of detail.references) {
      if (!/\.(md|txt|ya?ml)$/i.test(ref)) continue;
      const refContent = catalog.skillReference(summary.id, ref) ?? '';
      assert(!retiredToolPattern.test(refContent),
        `skill ${summary.id}/${ref} retains retired CLI or legacy tool references`);
    }
  }
});

test('shared/design-mention-titles.zh-CN.json covers 100% of kept entries with zero orphan keys', () => {
  resetDesignCatalogCache();
  const catalog = designCatalog();
  const zh = JSON.parse(readFileSync(zhMentionsPath, 'utf8')) as {
    templates: Record<string, string>;
    skills: Record<string, string>;
    systems?: Record<string, string>;
    skillAliases?: Record<string, string[]>;
    templateAliases?: Record<string, string[]>;
    systemAliases?: Record<string, string[]>;
  };

  const skillIds = new Set(catalog.skills().map(item => item.id));
  const templateIds = new Set(catalog.templates({ limit: 200 }).items.map(item => item.id));
  const systemIds = new Set(catalog.systems().map(item => item.id));

  for (const id of skillIds) {
    const title = zh.skills[id];
    assert(typeof title === 'string' && title.trim().length >= 2, `missing Chinese title for skill "${id}"`);
    assert(/[\u4e00-\u9fff]/.test(title), `expected Chinese characters in zh.skills["${id}"], got "${title}"`);
  }
  for (const key of Object.keys(zh.skills)) {
    assert(skillIds.has(key), `orphan key "${key}" in zh.skills for removed or nonexistent skill`);
  }
  for (const key of Object.keys(zh.skillAliases ?? {})) {
    assert(skillIds.has(key), `orphan key "${key}" in zh.skillAliases`);
    assert(Array.isArray(zh.skillAliases![key]) && zh.skillAliases![key].length > 0, `empty aliases for skill "${key}"`);
  }

  for (const id of templateIds) {
    assert(typeof zh.templates[id] === 'string' && zh.templates[id].trim().length > 0, `missing Chinese title for template "${id}"`);
  }
  for (const key of Object.keys(zh.templates)) {
    assert(templateIds.has(key), `orphan key "${key}" in zh.templates`);
  }
  for (const key of Object.keys(zh.templateAliases ?? {})) {
    assert(templateIds.has(key), `orphan key "${key}" in zh.templateAliases`);
  }

  for (const id of systemIds) {
    assert(typeof zh.systems?.[id] === 'string' && zh.systems[id].trim().length > 0, `missing Chinese title for system "${id}"`);
  }
  for (const key of Object.keys(zh.systems ?? {})) {
    assert(systemIds.has(key), `orphan key "${key}" in zh.systems`);
  }
  for (const key of Object.keys(zh.systemAliases ?? {})) {
    assert(systemIds.has(key), `orphan key "${key}" in zh.systemAliases`);
  }
});

test('design catalog bilingual & Chinese style search resolves PM/designer aesthetic queries with high precision', () => {
  resetDesignCatalogCache();
  const catalog = designCatalog();

  const skillCases: { query: string; expectedTopIds: string[]; scenario?: string }[] = [
    { query: '瑞士国际主义 / 网格排版', expectedTopIds: ['deck-swiss-international', 'digits-fintech-swiss-template', 'swiss-creative-mode-template', 'swiss-user-research-video-template'] },
    { query: '新粗野主义', expectedTopIds: ['brutalist-skill', 'swiss-creative-mode-template'] },
    { query: '酸性设计', expectedTopIds: ['frame-liquid-bg-hero', 'vfx-text-cursor', 'frame-glitch-title'] },
    { query: '赛博朋克', expectedTopIds: ['frame-glitch-title', 'brutalist-skill', 'vfx-text-cursor'] },
    { query: '极简留白 / 苹果风', expectedTopIds: ['minimalist-skill', 'ppt-keynote', 'soft-skill', 'emil-design-eng'] },
    { query: '复古报纸 / 杂志编辑风', expectedTopIds: ['article-magazine', 'field-notes-editorial-template', 'deck-guizang-editorial', 'html-ppt-retro-quarterly-review', 'frame-data-chart-nyt'] },
    { query: '玻璃拟态', expectedTopIds: ['frame-macos-notification', 'soft-skill', 'taste-skill', 'mockup-device-3d'] },
    { query: '毛玻璃', expectedTopIds: ['frame-macos-notification', 'soft-skill', 'social-spotify-card'] },
    { query: '孟菲斯', expectedTopIds: ['poster-hero', 'html-ppt-retro-quarterly-review', 'huashu-art-motion'] },
    { query: '国潮 / 东方水墨', expectedTopIds: ['huashu-art-motion', 'deck-guizang-editorial', 'weread-year-in-review-video-template'] },
    { query: '黑金商务路演', expectedTopIds: ['ppt-keynote', 'digits-fintech-swiss-template', 'after-hours-editorial-template', 'editorial-burgundy-principles-template'], scenario: 'deck' },
    { query: '玻璃擬態', expectedTopIds: ['frame-macos-notification', 'soft-skill', 'taste-skill'] },
    { query: '新粗野主義', expectedTopIds: ['brutalist-skill'] },
    { query: '酸性', expectedTopIds: ['frame-liquid-bg-hero', 'vfx-text-cursor', 'frame-glitch-title'] },
    { query: '粗野', expectedTopIds: ['brutalist-skill', 'swiss-creative-mode-template'] },
    { query: '赛博', expectedTopIds: ['frame-glitch-title', 'brutalist-skill', 'vfx-text-cursor'] },
  ];

  for (const { query, expectedTopIds, scenario } of skillCases) {
    const hits = catalog.skills({ q: query, scenario });
    assert(hits.length > 0, `expected skill search hits for "${query}"`);
    const top3 = hits.slice(0, 3).map(item => item.id);
    assert(
      top3.some(id => expectedTopIds.includes(id)),
      `expected top-3 skill hits for "${query}" (${JSON.stringify(top3)}) to intersect ${JSON.stringify(expectedTopIds)}`,
    );
  }

  // Distinct aesthetics must not suffer cross-style pollution from editorial templates
  assert.notEqual(catalog.skills({ q: '赛博朋克' })[0]?.id, 'after-hours-editorial-template');
  assert.notEqual(catalog.skills({ q: '毛玻璃' })[0]?.id, 'after-hours-editorial-template');
  assert.notEqual(catalog.skills({ q: '像素风' })[0]?.id, 'after-hours-editorial-template');
  assert.equal(catalog.skills({ q: '像素风' })[0]?.id, '8-bit-orbit-video-template');

  // Verify templates & design systems also resolve bilingual style queries accurately
  assert.equal(catalog.systems({ q: '玻璃拟态' })[0]?.id, 'glassmorphism');
  assert.equal(catalog.systems({ q: '新粗野主义' })[0]?.id, 'neobrutalism');
  assert(catalog.systems({ q: '国潮 / 东方水墨' }).slice(0, 2).some(item => item.id === 'kami'));
  assert(catalog.templates({ q: '孟菲斯', limit: 3 }).items.some(item => item.id === 'hps-memphis-pop'));
  assert(catalog.templates({ q: '酸性设计', limit: 3 }).items.some(item => item.id === 'hps-y2k-chrome' || item.id === 'webgl-holographic-foil'));
  assert(catalog.templates({ q: '黑金商务路演', limit: 3 }).items.some(item => item.id === 'huashu-keynote-black' || item.id === 'huashu-golden-circle'));

  // Short aesthetic stems must resolve their movement cleanly across templates and systems
  assert.equal(catalog.systems({ q: '粗野' })[0]?.id, 'brutalism');
  assert(catalog.templates({ q: '酸性', limit: 3 }).items.some(item => item.id === 'hps-y2k-chrome' || item.id === 'webgl-holographic-foil'));
  assert(catalog.systems({ q: '赛博' }).slice(0, 3).some(item => item.id === 'neon' || item.id === 'hud'));

  // Generic deliverable or category nouns must never hijack into a single narrow aesthetic movement
  const designTemplates = catalog.templates({ q: '设计', limit: 50 }).items;
  assert(designTemplates.length >= 6, 'generic query "设计" must match general design templates');
  assert(designTemplates.some(item => item.id === 'critique' || item.id === 'ppt-keynote'),
    'generic query "设计" must not collapse to acid-y2k templates');
  assert.equal(catalog.systems({ q: '设计' }).length, catalog.systems().length,
    'generic query "设计" must match all design systems rather than collapsing to acid-y2k');
  assert(catalog.skills({ q: '设计' }).length >= 15, 'generic query "设计" must recall general design skills');
  assert(catalog.templates({ q: '风格', limit: 50 }).items.some(item => item.id === 'web-prototype-taste-soft' && item.id !== 'deck-swiss-international'),
    'generic query "风格" must not hijack into swiss-grid alone');
  assert.equal(catalog.systems({ q: '系统' }).length, catalog.systems().length,
    'generic query "系统" must match all design systems rather than collapsing to swiss-grid');
  assert(catalog.templates({ q: '汇报', limit: 50 }).items.length >= 20, 'generic query "汇报" must not collapse to black-gold-exec');
  assert(catalog.templates({ q: '卡片', limit: 50 }).items.length >= 20, 'generic query "卡片" must not collapse to xiaohongshu-social');
  assert(catalog.skills({ q: '排版' }).length >= 15, 'generic query "排版" must recall general typography/layout entries');
  assert(catalog.skills({ q: '视觉' }).length >= 15, 'generic query "视觉" must not collapse to acid-y2k');
});

test('library/design enforces 200 KB per-file limit and keeps attribution notices', () => {
  assert(existsSync(path.join(designLibraryRoot, 'LICENSE-open-design')));
  assert(existsSync(path.join(designLibraryRoot, 'NOTICE.md')));
  assert(existsSync(path.join(designLibraryRoot, 'README.md')));
  for (const file of walkFiles(designLibraryRoot)) {
    const size = statSync(file).size;
    assert(size <= 200 * 1024, `${path.relative(designLibraryRoot, file)} exceeds 200 KB (${size} bytes)`);
  }
  const sizeZh = statSync(zhMentionsPath).size;
  assert(sizeZh <= 200 * 1024, `shared/design-mention-titles.zh-CN.json exceeds 200 KB (${sizeZh} bytes)`);
  const deckGuide = readFileSync(path.join(designLibraryRoot, 'scenarios', 'deck.md'), 'utf8');
  assert(deckGuide.includes('od:slide-state'), 'deck guide must document the deck host protocol');
});

test('designPreviewHeaders enforces strict CSP sandbox on SVG and XML media types', () => {
  for (const mime of [
    'image/svg+xml',
    'image/svg+xml; charset=utf-8',
    'IMAGE/SVG+XML; charset=utf-8',
    'application/xml',
    'application/xml; charset=utf-8',
    'text/xml',
    'text/xml; charset=utf-8',
    'application/xhtml+xml',
    'application/xhtml+xml; charset=utf-8',
  ]) {
    assert.equal(isSandboxedXmlPreviewMime(mime), true, `Expected XML/SVG sandbox classification for ${mime}`);
    const headers = designPreviewHeaders(mime, 'no-store');
    assert.equal(headers['Content-Security-Policy'], DESIGN_XML_PREVIEW_CSP, `Expected strict CSP sandbox for ${mime}`);
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['Access-Control-Allow-Origin'], '*');
  }

  for (const file of ['diagram.svg', 'feed.xml']) {
    const headers = designPreviewHeaders(designMimeFor(file), 'no-store');
    assert.equal(headers['Content-Security-Policy'], DESIGN_XML_PREVIEW_CSP, `Expected strict CSP sandbox for ${file}`);
  }
});

test('designPreviewHeaders keeps HTML sandboxed without allow-same-origin and leaves static sub-resources un-sandboxed', () => {
  const htmlHeaders = designPreviewHeaders('text/html; charset=utf-8', 'no-store');
  const csp = htmlHeaders['Content-Security-Policy'] ?? '';
  assert.match(csp, /^sandbox /);
  assert.equal(csp.includes('allow-same-origin'), false);

  for (const mime of ['text/css; charset=utf-8', 'application/json; charset=utf-8', 'image/png', 'application/octet-stream']) {
    assert.equal(isSandboxedXmlPreviewMime(mime), false);
    assert.equal(designPreviewHeaders(mime, 'no-store')['Content-Security-Policy'], undefined);
  }
});

test('designIsolatedSnapshotCsp sandboxes HTML and SVG/XML snapshot responses', () => {
  const origin = 'http://127.0.0.1:4321';
  const htmlCsp = designIsolatedSnapshotCsp('text/html; charset=utf-8', origin, true) ?? '';
  assert.match(htmlCsp, /^sandbox allow-scripts;/);
  assert.equal(htmlCsp.includes(`frame-src ${origin}`), true);

  for (const mime of ['image/svg+xml', 'application/xml; charset=utf-8', 'text/xml', 'application/xhtml+xml']) {
    assert.equal(designIsolatedSnapshotCsp(mime, origin), DESIGN_XML_PREVIEW_CSP);
  }

  assert.equal(designIsolatedSnapshotCsp('text/css; charset=utf-8', origin), undefined);
});

test('designCatalog().system resolves case-insensitive slugs, prefixed IDs, and exact titles while blocking traversal (OPEND-8324)', () => {
  resetDesignCatalogCache();
  const catalog = designCatalog();
  for (const input of ['clean', 'Clean', 'CLEAN', 'catalog:clean', 'design-system:Clean']) {
    const resolved = catalog.system(input);
    assert.ok(resolved, `expected "${input}" to resolve to clean design system`);
    assert.equal(resolved.id, 'clean');
  }
  assert.equal(catalog.system('../clean'), null);
  assert.equal(catalog.system('clean/../../etc'), null);
  assert.equal(catalog.system('does-not-exist-xyz'), null);
});

test('flagship 43 creation skills (Wave 1 + Wave 2) load cleanly with valid frontmatter, licenses, zh-CN aliases, and zero unregistered opentv_* tools', () => {
  resetDesignCatalogCache();
  const catalog = designCatalog();
  const zh = JSON.parse(readFileSync(zhMentionsPath, 'utf8')) as {
    skills: Record<string, string>;
    skillAliases?: Record<string, string[]>;
  };

  const flagshipIds = [
    // Wave 1 (19)
    'viral-video-remix',
    'first-last-frame-vfx-transition',
    'ecommerce-listing-kit',
    'product-ad-ugc-video',
    'remove-ai-slop-realism',
    'video-image-reverse-prompt',
    'script-to-cinema-storyboard',
    'short-drama-hook-script-doctor',
    'viral-thumbnail-cover-maker',
    'brand-packaging-system',
    'character-turnaround-sheet',
    'cinema-camera-action-director',
    'image-hd-upscale-restore',
    'multi-angle-relight',
    'video-dubbing-lipsync',
    'viral-3d-blindbox-portrait',
    'film-lookbook-style-bible',
    'playable-game-builder',
    'game-pv-assets-pack',
    // Wave 2 (24)
    'virtual-try-on-outfit',
    'giant-product-surreal-ad',
    'miniature-product-world',
    'brand-tvc-commercial-film',
    'ecommerce-hero-resize-adapt',
    'product-unboxing-reveal',
    'ai-music-video-mv',
    'ai-anime-comic-drama',
    'ai-digital-human-presenter',
    'novel-to-short-drama',
    'hero-entrance-spotlight',
    'handdrawn-live-doodle-video',
    'painting-scene-flythrough',
    'lifestyle-handheld-vlog',
    'brand-mascot-ip-designer',
    'visual-infographic-designer',
    'ai-documentary-storyteller',
    'high-conversion-ad-copy',
    'social-og-share-cards',
    'visual-slide-deck-maker',
    'podcast-video-repurpose',
    'game-level-and-feel-polish',
    'interactive-visual-novel',
    'pet-portrait-studio',
  ];

  for (const id of flagshipIds) {
    const detail = catalog.skill(id);
    assert.ok(detail, `flagship skill "${id}" must load from catalog`);
    assert.ok(detail.content.startsWith('---'), `flagship skill "${id}" must begin with YAML frontmatter`);
    assert.ok(detail.content.length >= 400, `flagship skill "${id}" SKILL.md is unexpectedly short (${detail.content.length})`);
    assert.doesNotMatch(detail.content, /\bopentv_[a-z0-9_]+\b/i, `flagship skill "${id}" must not call unregistered opentv_* tools`);
    assert.doesNotMatch(detail.content, /data\.stage3d[^\n]*opendesign_(?:file|project)_write/i, `flagship skill "${id}" must author TV stage3d via canvas_author`);
    assert.doesNotMatch(detail.content, /\$\d+\.\d+/i, `flagship skill "${id}" must quote live rates instead of hardcoded dollar prices`);
    assert.doesNotMatch(detail.content, /unless auto-run was requested|1\/10-cost/i, `${id} must not bypass approval or promise a fixed discount`);
    assert.match(detail.content, /explicit production request/i, `${id} must distinguish advice from production`);
    assert.match(detail.content, /current quote.*approval/i, `${id} must require approval of the current quote`);
    assert.doesNotMatch(detail.content, /feishu\.cn|LibTV|竞品调研附录/i, `flagship skill "${id}" must not retain internal competitor research notes`);
    assert.ok(existsSync(path.join(designLibraryRoot, 'skills', id, 'LICENSE')), `flagship skill "${id}" must bundle LICENSE`);
    assert.ok(zh.skills[id]?.trim().length >= 2, `flagship skill "${id}" must have a zh-CN title`);
    assert.ok((zh.skillAliases?.[id]?.length ?? 0) >= 1, `flagship skill "${id}" must have zh-CN search aliases`);
  }
  for (const apacheGameSkill of ['playable-game-builder', 'game-pv-assets-pack', 'game-level-and-feel-polish', 'interactive-visual-novel']) {
    const noticePath = path.join(designLibraryRoot, 'skills', apacheGameSkill, 'NOTICE');
    assert.ok(existsSync(noticePath), `${apacheGameSkill} must bundle Apache-2.0 NOTICE`);
    const noticeBody = readFileSync(noticePath, 'utf8');
    assert.match(noticeBody, /\.\.\/\.\.\/LICENSE-open-design/, `${apacheGameSkill}/NOTICE must point to bundled ../../LICENSE-open-design`);
    const licenseBody = readFileSync(path.resolve(path.dirname(noticePath), '../../LICENSE-open-design'), 'utf8');
    assert.match(licenseBody, /Apache License\s+Version 2\.0/i, 'referenced LICENSE-open-design must contain full Apache-2.0 text');
  }
});
