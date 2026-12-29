import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { getWorkflow, markdownHrefs, readWorkflowResource, workflowDocumentAliases, workflowReferences } from '../shared/workflow.ts';

test('legacy video Skill paths resolve through aliases without leaving stale copies on disk', async () => {
  for (const [legacy, canonical] of Object.entries(workflowDocumentAliases)) {
    await assert.rejects(readFile(new URL('../' + legacy, import.meta.url), 'utf8'), { code: 'ENOENT' }, 'Old local paths must not keep a forwarding copy: ' + legacy);
    const linked = workflowReferences(`[legacy](/${legacy})`.replace('(/' + legacy, '(../../' + legacy.replace(/^skills\//, '')), 'skills/openmotion-video/workflows/recreate.md');
    assert.equal(linked.length, 1);
    assert.equal(linked[0].documentId, canonical);
  }
  for (const section of ['decisions', 'review'] as const) {
    const current = await getWorkflow(section, 'production');
    const previous = JSON.parse((await readWorkflowResource(`openmotion://workflow/director/${section}`, '/unused')).text);
    assert.equal(previous.workflow, 'director');
    assert.equal(previous.section, section);
    assert.equal(previous.documentId, current.documentId);
    assert.equal(previous.content, current.content);
    assert.equal(previous.contentHash, current.contentHash);
    assert.deepEqual(previous.references, current.references);
  }
});

test('provider guides belong to the media Skill while older production resources return the same bodies', async () => {
  for (const provider of ['account', 'compatible', 'fal', 'opendesign', 'atlascloud', 'wavespeed']) {
    const current = await getWorkflow(provider, 'media');
    const previous = JSON.parse((await readWorkflowResource(`openmotion://workflow/production/${provider}`, '/unused')).text);
    assert.equal(current.documentId, `skills/openmotion-media/references/providers/${provider}.md`);
    assert.equal(previous.documentId, current.documentId);
    assert.equal(previous.contentHash, current.contentHash);
    assert.deepEqual(workflowReferences(`[guide](references/providers/${provider}.md)`, 'skills/openmotion-media/SKILL.md'), [{ workflow: 'media', section: provider, documentId: current.documentId }]);
    assert.doesNotMatch(current.content, /```bash/, `${provider} templates must not use shell wire examples`);
    for (const block of current.content.matchAll(/```json\n([\s\S]*?)\n```/g)) {
      const input = JSON.parse(block[1]);
      assert.ok(!Object.hasOwn(input, 'projectId'), `${provider} generation must remain project-independent`);
      if (input.action === 'transcript' && input.transcript.command === 'submit') {
        assert.equal(input.transcript.projectId, 'PROJECT_ID', 'Transcription must identify the project-owned source');
        assert.ok(input.transcript.sourcePath);
      }
    }
  }
});

test('shared audio execution and review do not require original sound design or contributor evaluation', async () => {
  const sound = await getWorkflow('sound');
  const review = await getWorkflow('review');
  for (const document of [sound, review]) {
    assert.ok(!document.references.some(reference => reference.workflow === 'director'));
    assert.ok(!document.content.includes('## Skill 自身的行为验证'));
  }
  assert.match(sound.content, /锁定画面版本/);
  assert.match(sound.content, /实际使用的音频版本/);
  assert.match(sound.content, /正常速度声画体验/);
});

test('template orchestration depends on shared execution without reverse overrides', async () => {
  for (const section of ['context', 'native', 'production', 'templates', 'verification']) {
    const document = await getWorkflow(section);
    assert.ok(!document.references.some(reference => reference.workflow === 'template' || reference.workflow === 'recreate'), section);
  }
  const unchanged = await getWorkflow('unchanged', 'template');
  for (const section of ['native', 'production', 'verification']) {
    assert.ok(unchanged.references.some(reference => reference.workflow === 'production' && reference.section === section));
  }
  for (const section of ['firstuse', 'recipes']) {
    assert.equal((await getWorkflow(section, 'template')).workflow, 'template');
  }
  const catalog = await getWorkflow('templates');
  assert.ok(!catalog.content.includes('## First-run experience defaults'));
  assert.ok(!catalog.content.includes('## `product-proof`'));
});

test('shared delivery prefers native playback and forbids uncertain duplicate previews', async () => {
  const runtime = await getWorkflow('production');
  const verification = await getWorkflow('verification');
  const templates = await getWorkflow('templates');
  const template = await getWorkflow('start', 'template');
  assert.match(runtime.content, /In Codex, the default is one video embed in the final reply/);
  assert.match(runtime.content, /do not call `openmotion_show_video` on this route/);
  assert.match(runtime.content, /Only when native preview is unavailable and the connection exposes/);
  assert.match(runtime.content, /If neither route is usable, deliver an accessible verified file\/link/);
  assert.match(runtime.content, /mutually exclusive for the same completed export/);
  assert.match(runtime.content, /uncertain rendering result does not authorize another preview/);
  assert.match(runtime.content, /same SHA-256/);
  assert.match(runtime.content, /Never overwrite a path already embedded for an earlier version/);
  assert.match(runtime.content, /Use a plain link, not another video embed/);
  for (const document of [verification, templates]) {
    assert.ok(document.references.some(reference => reference.section === 'production'));
    assert.match(document.content, /production\.md#choose-one-final-video-preview/);
  }
  assert.match(template.content, /selects the final preview independently of download requests/);
  for (const route of ['production', 'director', 'template', 'recreate']) {
    const entry = await getWorkflow('start', route);
    assert.doesNotMatch(entry.content, /只有用户明确要 MP4|否则导出只用于自检|Do not copy, link or attach MP4s/);
    assert.match(entry.content, /choose-one-final-video-preview|shared final-video delivery workflow|shared delivery flow/);
  }
});

test('final presentation timeout preserves file verification and pending editor evidence', async () => {
  const runtime = await getWorkflow('production');
  const verification = await getWorkflow('verification');
  const native = await getWorkflow('native');
  assert.match(runtime.content, /openmotion_show_video` in its own host tool call/);
  assert.match(runtime.content, /about 60 seconds[\s\S]*already verified MP4's absolute file path and finish/);
  assert.match(runtime.content, /timeout cannot turn a pending\/hidden\/unavailable editor into confirmed delivery/);
  assert.match(verification.content, /Retain all actual-file playback checks above/);
  assert.match(verification.content, /Play from start to end/);
  assert.match(verification.content, /Replay from the beginning/);
  assert.match(native.content, /only a visible preview with the latest content actually inspected can be `confirmed`/);
});

test('recreation delivers the same final version once and limits file supplementation', async () => {
  const recreate = await getWorkflow('start', 'recreate');
  assert.match(recreate.content, /same version's verified final video once/);
  assert.match(recreate.content, /host-native embedding without a download request/);
  assert.match(recreate.content, /Playback recovery reuses the completed export/);
  const delivery = await getWorkflow('verification', 'recreate');
  assert.match(delivery.content, /openmotion_export_request\(\{projectId,workId,requestId,versionId,expectedRevision,audio\}\)/);
  assert.match(delivery.content, /same editor version and workId, presenting the final chat video once/);
});

test('cold-start scoped examples expose only the shared methods needed by each request', async () => {
  const context = await getWorkflow('context');
  const cases = [
    { request: '局部改字', sections: ['edit', 'production', 'native', 'review'] },
    { request: '换已选现成音乐', sections: ['edit', 'materials', 'production', 'sound', 'review', 'native'] },
    { request: '原样模板，明确要 HTML／工程文件', sections: ['production', 'native', 'verification'] },
    { request: '原样模板，明确要 MP4', sections: ['verification'] },
  ];
  for (const { request, sections } of cases) {
    const row = context.content.split('\n').find(line => line.startsWith(`| ${request}`));
    assert.ok(row, request);
    const references = workflowReferences(row, context.documentId);
    assert.deepEqual(references.map(reference => reference.section), sections, request);
    for (const reference of references) {
      assert.equal(reference.workflow, 'production');
      const response = JSON.parse((await readWorkflowResource(`openmotion://workflow/${reference.workflow}/${reference.section}`, '/unused')).text);
      assert.equal(response.documentId, reference.documentId);
      assert.ok(!response.references.some(target => target.workflow === 'director'), request);
    }
  }
  const unchanged = await getWorkflow('unchanged', 'template');
  assert.deepEqual(unchanged.references.map(reference => reference.section), ['production', 'verification', 'native']);
  assert.match(unchanged.content, /HTML\/project-only requests finish[\s\S]*without an export or MP4 playback task/);
  assert.match(unchanged.content, /Read the engine authoring guide, creative review, material selection and edit references when the task actually needs authoring or a detected defect/);
  assert.match(context.content, /`references` 是发现索引，不代表每个目标都必读/);
});

test('reference-video routes share one reading and measurement method and keep only their own rules', async () => {
  const shared = await getWorkflow('reference');
  assert.equal(shared.documentId, 'skills/openmotion-video/references/shared/reference-video.md');
  assert.ok(!shared.references.some(reference => reference.workflow !== 'production'));
  assert.ok(!/openmotion-(recreate|video-to-template)|TEMPLATE\.md/.test(shared.content), 'Shared reading must not name a selecting entry or its record format');
  for (const phrase of ['never evidence of motion', 'measure probe', 'two consecutive fixes', 'Restore a missing original hard cut', 'distinctive lettering', 'runtime/media/bin']) {
    assert.ok(shared.content.includes(phrase), phrase);
  }
  const routes = [
    ['recreate', ['start', 'rebuild']],
    ['video-to-template', ['start', 'measure', 'rebuild']],
  ] as const;
  for (const [workflow, sections] of routes) {
    for (const section of sections) {
      const document = await getWorkflow(section, workflow);
      for (const phrase of ['navigation only', 'measure probe', 'Google Fonts', 'runtime/media/bin', 'one clip per object', 'mouse pointer with an inset', 'never claim to have watched', 'never as passed', 'two consecutive fixes']) {
        assert.ok(!document.content.includes(phrase), `${workflow}/${section} repeats shared method: ${phrase}`);
      }
    }
    const start = await getWorkflow('start', workflow);
    const rebuild = await getWorkflow('rebuild', workflow);
    assert.ok([...start.references, ...rebuild.references].some(reference => reference.workflow === 'production' && reference.section === 'reference'), workflow);
  }
  const context = await getWorkflow('context');
  for (const request of ['| 复刻视频', '| 视频转可复用模板']) {
    const row = context.content.split('\n').find(line => line.startsWith(request));
    assert.ok(row && workflowReferences(row, context.documentId).some(reference => reference.section === 'reference'), request);
  }
});

const skillRoot = new URL('../skills/', import.meta.url);
const videoWorkflows = ['director', 'production', 'recreate', 'template-to-video', 'video-to-template'];
const creativeDomains = ['openmotion-video', 'openmotion-game', 'openmotion-design'];

async function skillMarkdown() {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(skillRoot, { recursive: true })).filter(file => file.endsWith('.md')).map(file => file.split('\\').join('/')).sort();
  return Promise.all(files.map(async file => ({ file, text: await readFile(new URL(file, skillRoot), 'utf8') })));
}

const withoutCode = (text: string) => text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, ' ').replace(/`[^`\n]*`/g, ' ');

test('the media Skill stays self-contained (zero cross-Skill links) and serves every domain without naming sub-routes', async () => {
  const crossings: string[] = [];
  for (const { file, text } of await skillMarkdown()) {
    if (!file.startsWith('openmotion-media/')) continue;
    assert.doesNotMatch(text, /openmotion-(?:director|recreate|template-to-video|video-to-template)\b|workflow\/(?:director|recreate|template|video-to-template)\//, file);
    for (const rawTarget of markdownHrefs(text)) {
      const target = rawTarget.split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(target) || target.startsWith('/')) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
      if (!resolved.startsWith('..') && resolved.split('/')[0] !== 'openmotion-media') crossings.push(`${file} -> ${resolved}`);
    }
  }
  assert.deepEqual(crossings, []);
});

test('creative domains form a strict DAG with zero cross-linking between video, game and design', async () => {
  const crossings: string[] = [];
  for (const { file, text } of await skillMarkdown()) {
    const [owner] = file.split('/');
    if (!creativeDomains.includes(owner)) continue;
    for (const rawTarget of markdownHrefs(text)) {
      const target = rawTarget.split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(target) || target.startsWith('/')) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
      if (resolved.startsWith('..')) continue;
      const [entry] = resolved.split('/');
      if (entry !== owner && creativeDomains.includes(entry)) crossings.push(`${file} -> ${resolved}`);
    }
  }
  assert.deepEqual(crossings, []);
});

test('non-media Skills reach openmotion-media only through its SKILL.md or shared media contracts', async () => {
  const allowedMediaTargets = new Set(['SKILL.md', 'references/materials.md']);
  const crossings: string[] = [];
  for (const { file, text } of await skillMarkdown()) {
    const [owner] = file.split('/');
    if (owner === 'openmotion-media') continue;
    for (const rawTarget of markdownHrefs(text)) {
      const target = rawTarget.split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(target)) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
      const [entry, ...rest] = resolved.split('/');
      if (entry === 'openmotion-media' && !allowedMediaTargets.has(rest.join('/'))) crossings.push(`${file} -> ${resolved}`);
    }
  }
  assert.deepEqual(crossings, []);
});

test('entry routing tables in openmotion and openmotion-video cover every domain and video workflow consistently', async () => {
  const bootstrap = await readFile(new URL('openmotion/SKILL.md', skillRoot), 'utf8');
  for (const domain of ['openmotion-video', 'openmotion-game', 'openmotion-design', 'openmotion-media']) {
    assert.ok(bootstrap.includes(domain), `openmotion/SKILL.md missing ${domain}`);
  }
  const videoRouter = await getWorkflow('start', 'video');
  const production = await getWorkflow('start', 'production');
  for (const workflow of videoWorkflows) {
    assert.ok(videoRouter.content.includes(`workflows/${workflow}.md`), `openmotion-video/SKILL.md missing link to workflows/${workflow}.md`);
    if (workflow !== 'production') {
      assert.ok(production.content.includes(`${workflow}.md`), `production.md missing fallback link to ${workflow}.md`);
    }
  }
});

test('no long sentence is copied between Skill files', async () => {
  // Chinese characters are paired so a twelve-token window covers a clause in either language.
  const tokens = (text: string) => (withoutCode(text).replace(/\]\([^)]*\)/g, ']').match(/\p{Script=Han}+|[A-Za-z0-9_]+/gu) ?? [])
    .flatMap(token => /\p{Script=Han}/u.test(token) ? token.match(/.{1,2}/gu)! : [token.toLowerCase()]);
  const width = 12;
  const seen = new Map<string, string>();
  const copies = new Set<string>();
  for (const { file, text } of await skillMarkdown()) {
    const words = tokens(text);
    for (let index = 0; index + width <= words.length; index++) {
      const shingle = words.slice(index, index + width).join(' ');
      const first = seen.get(shingle);
      // Provider guides and standalone public entry Skills (openmotion, opengame) must each stand alone.
      const providers = (name: string) => name.startsWith('openmotion-media/references/providers/');
      const publicEntry = (name: string) => name === 'opengame/SKILL.md' || name === 'openmotion/SKILL.md';
      if (first && first !== file && !(providers(first) && providers(file)) && !(publicEntry(first) || publicEntry(file))) copies.add(`${first} | ${file}: ${shingle}`);
      else if (!first) seen.set(shingle, file);
    }
  }
  assert.deepEqual([...copies], []);
});

test('each moved rule stays in its owner and entries link to it', async () => {
  const owners = [
    ['native', ['## Editable preview handoff', '### Continuing edits', '### Codex host calls', '## Project loop']],
    ['templates', ['## First-run delivery']],
    ['context', ['## 中途换入口', '## 工具连接', '## 共享质量，按职责应用']],
    ['reference', ['## Check fidelity and edit dependencies']],
  ] as const;
  for (const [section, headings] of owners) {
    const document = await getWorkflow(section);
    for (const heading of headings) assert.ok(document.content.split('\n').includes(heading), `${section}: ${heading}`);
  }
  const jobs = await getWorkflow('jobs', 'media');
  const providerGuides = (await readdir(new URL('../skills/openmotion-media/references/providers/', import.meta.url))).filter(name => name.endsWith('.md')).map(name => 'skills/openmotion-media/references/providers/' + name).sort();
  assert.deepEqual(jobs.references.filter(reference => reference.documentId.includes('/providers/')).map(reference => reference.documentId).sort(), providerGuides);
  const links = [
    ['recreate', 'templates', 'first-run-delivery'],
    ['template', 'templates', 'first-run-delivery'],
    ['recreate', 'native', 'editable-preview-handoff'],
    ['template', 'native', 'editable-preview-handoff'],
    ['director', 'native', 'editable-preview-handoff'],
    ['production', 'native', 'continuing-edits'],
  ] as const;
  for (const [workflow, section, anchor] of links) {
    assert.ok((await getWorkflow('start', workflow)).content.includes(`${section}.md#${anchor}`), `${workflow} -> ${section}#${anchor}`);
  }
  const planning = await getWorkflow('planning', 'media');
  assert.match(planning.content, /the calling entry decides how generated media serves the motion design/);
  assert.match((await getWorkflow('start', 'director')).content, /生成只升级动态影片，不替代它/);
  assert.match((await getWorkflow('start', 'recreate')).content, /Keep the reference's story, shot order, motion, holds and cuts around generated media/);
  assert.match((await getWorkflow('start', 'production')).content, /生成或替换的素材原位接替原素材/);
  assert.match((await getWorkflow('start', 'template')).content, /A generated or replacement asset takes the planned/);
});

test('narration and editable captions strategy stays in sound.md and routes link without duplicating it', async () => {
  const sound = await getWorkflow('sound');
  assert.match(sound.content, /## 配音与可编辑字幕协同/);
  assert.match(sound.content, /大字排版[\s\S]*不额外叠加/);
  assert.match(sound.content, /opendesign[\s\S]*account/);
  assert.match(sound.content, /job\.result[\s\S]*version\.result/);
  assert.match(sound.content, /alignment[\s\S]*sentences/);
  assert.match(sound.content, /silencedetect/);
  assert.match(sound.content, /caption_add[\s\S]*requestId/);
  assert.match(sound.content, /caption_update[\s\S]*transcriptId[\s\S]*captionSettings[\s\S]*remove:\s*true/);
  assert.match(sound.content, /document\.id[\s\S]*document\.revision[\s\S]*expectedTranscriptRevision/);
  assert.match(sound.content, /data-timeline-locked/);
  assert.match(sound.content, /captionSettings:\s*\{\s*pacing:\s*"word"\s*\}/);
  assert.match(sound.content, /caption_tracks[\s\S]*kind:\s*"caption"[\s\S]*cueCount > 0/);
  assert.ok(sound.references.some(reference => reference.workflow === 'production' && reference.section === 'transcripts'));

  for (const [workflow, section] of [
    ['production', 'materials'],
    ['production', 'context'],
    ['director', 'start'],
    ['director', 'actions'],
    ['recreate', 'start'],
    ['template', 'start'],
  ] as const) {
    const doc = await getWorkflow(section, workflow);
    const expectsAnchor = !(workflow === 'production' && section === 'context');
    assert.ok(doc.content.includes(expectsAnchor ? 'sound.md#配音与可编辑字幕协同' : 'sound.md'), `${workflow}/${section} must link to shared sound/caption sync`);
    assert.ok(doc.references.some(reference => reference.workflow === 'production' && reference.section === 'sound'), `${workflow}/${section}`);
  }

  const verification = await getWorkflow('verification');
  assert.match(verification.content, /caption_tracks/);
  const recreateVerification = await getWorkflow('verification', 'recreate');
  assert.match(recreateVerification.content, /caption_tracks/);
  const planning = await getWorkflow('planning', 'media');
  const inspection = await getWorkflow('inspection', 'media');
  assert.match(planning.content, /opendesign[\s\S]*job\.result[\s\S]*account/);
  assert.match(inspection.content, /opendesign[\s\S]*job\.result[\s\S]*versionId[\s\S]*version\.result/);
});

test('OPEND-5424 generation timing, cross-shot consistency and mixed-media boundaries stay single-sourced', async () => {
  const mediaContracts = await getWorkflow('materials', 'media');
  const videoMaterials = await getWorkflow('materials', 'production');
  assert.equal(mediaContracts.documentId, 'skills/openmotion-media/references/materials.md');
  assert.equal(videoMaterials.documentId, 'skills/openmotion-video/references/shared/materials.md');
  assert.match(mediaContracts.content, /### Generation timing ladder/);
  assert.match(mediaContracts.content, /## Cross-shot consistency/);
  assert.match(mediaContracts.content, /image-to-video \(I2V\)/);
  assert.match(mediaContracts.content, /Lock one visual anchor first/);
  assert.match(mediaContracts.content, /continuation cut/);
  assert.match(mediaContracts.content, /angle\/scene change/);
  assert.match(mediaContracts.content, /action-ready before I2V/);
  assert.match(videoMaterials.content, /## Mixed-media recreation boundaries/);

  for (const [workflow, section, anchors] of [
    ['director', 'start', ['#generation-timing-ladder', '#cross-shot-consistency']],
    ['recreate', 'start', ['#generation-timing-ladder', '#cross-shot-consistency', '#mixed-media-recreation-boundaries']],
    ['template', 'start', ['#generation-timing-ladder', '#cross-shot-consistency']],
    ['video-to-template', 'rebuild', ['#generation-timing-ladder', '#cross-shot-consistency', '#mixed-media-recreation-boundaries']],
    ['media', 'planning', ['#generation-timing-ladder', '#cross-shot-consistency']],
  ] as const) {
    const doc = await getWorkflow(section, workflow);
    for (const anchor of anchors) {
      assert.ok(doc.content.includes(`materials.md${anchor}`), `${workflow}/${section} must link to materials.md${anchor}`);
    }
  }

  const jobs = await getWorkflow('jobs', 'media');
  assert.match(jobs.content, /dependent cross-shot chains/i);
  assert.match(jobs.content, /unapproved extra paid image-edit jobs/i);
  const inspection = await getWorkflow('inspection', 'media');
  assert.match(inspection.content, /beginning pose/);
  assert.match(inspection.content, /side-by-side against the anchor/);

  const reference = await getWorkflow('reference');
  assert.match(reference.content, /cut audit[\s\S]*measure cuts[\s\S]*three frames/);
  const v2tVerify = await getWorkflow('verification', 'video-to-template');
  assert.ok(v2tVerify.content.includes('reference-video.md#check-fidelity-and-edit-dependencies'));
  assert.doesNotMatch(v2tVerify.content, /no fixed number of permitted rounds/);
});

test('surgical editing, readable source formatting and template adaptation stay decoupled in their single owners', async () => {
  const edit = await getWorkflow('edit');
  assert.ok(edit.content.split('\n').includes('### 大文件原地修改与保存前结构核对'));
  assert.match(edit.content, /data-composition-src[\s\S]*data-hf-id[\s\S]*90%[\s\S]*70%/);
  assert.match(edit.content, /最多重做 1 次/);

  const native = await getWorkflow('native');
  assert.ok(native.content.split('\n').includes('### Readable multi-line source'));

  const reference = await getWorkflow('reference');
  assert.ok(reference.content.includes('native.md#readable-multi-line-source'));
  assert.ok(reference.references.some(ref => ref.workflow === 'production' && ref.section === 'native'));

  const v2tVerify = await getWorkflow('verification', 'video-to-template');
  assert.ok(v2tVerify.content.includes('native.md#readable-multi-line-source'));
  const recreateVerify = await getWorkflow('verification', 'recreate');
  assert.ok(recreateVerify.content.includes('native.md#readable-multi-line-source'));

  const templateStart = await getWorkflow('start', 'template');
  assert.ok(templateStart.content.includes('edit.md#大文件原地修改与保存前结构核对'));
  assert.ok(templateStart.content.includes('references/template-to-video/adaptation.md'));
  assert.ok(templateStart.content.includes('fonts.md#use-the-normal-project-write-boundary'));
  assert.ok(templateStart.references.some(ref => ref.workflow === 'template' && ref.section === 'adaptation'));
  assert.ok(templateStart.references.some(ref => ref.workflow === 'production' && ref.section === 'edit'));
  assert.ok(templateStart.references.some(ref => ref.workflow === 'production' && ref.section === 'fonts'));

  const adaptation = await getWorkflow('adaptation', 'template');
  assert.equal(adaptation.documentId, 'skills/openmotion-video/references/template-to-video/adaptation.md');
  assert.ok(adaptation.references.some(ref => ref.workflow === 'production' && ref.section === 'edit'));
  assert.ok(adaptation.references.some(ref => ref.workflow === 'production' && ref.section === 'materials'));
  assert.ok(adaptation.references.some(ref => ref.workflow === 'production' && ref.section === 'sound'));
  assert.ok(adaptation.content.includes('edit.md#大文件原地修改与保存前结构核对'));
  assert.ok(adaptation.content.includes('edit.md#让下一轮接着当前结果'));
  assert.ok(adaptation.content.includes('sound.md#配音与可编辑字幕协同'));
  assert.match(adaptation.content, /Hard cap[\s\S]*Approximate target|Approximate target[\s\S]*Hard cap/);
  assert.match(adaptation.content, /Narration\/TTS precedence/);
});

test('openmotion-game prioritizes multimodal discovery, 3-view->3D slot, and mandatory sign-in/subscription onboarding', async () => {
  const { gameAssetInstructions } = await import('../shared/game-contract.ts');
  const gameStart = await getWorkflow('start', 'game');
  const discoverIndex = gameStart.content.indexOf('Discover live capabilities first');
  const recoveryIndex = gameStart.content.indexOf('Unavailable, plan-gated, or low-balance recovery');
  assert.ok(discoverIndex > 0, 'openmotion-game SKILL.md must start multimodal routing with live capability discovery');
  assert.ok(recoveryIndex > discoverIndex, 'unavailable/plan-gated recovery must follow live capability discovery');
  assert.doesNotMatch(gameStart.content, /Pure-code & Playable Ad boundary/);
  assert.doesNotMatch(gameStart.content, /no-nag setup boundary/);
  assert.doesNotMatch(gameStart.content, /ignore `settingsHandoff`/);
  assert.match(gameStart.content, /3-view turnaround[\s\S]*Image-to-3D/);
  assert.match(gameStart.content, /agent_media_signed_out[\s\S]*\*\*must\*\* call `openmotion_open_preview`/);
  assert.match(gameStart.content, /agent_media_upgrade_free[\s\S]*agent_media_upgrade_go[\s\S]*\*\*must\*\* call `openmotion_open_preview`/);
  assert.doesNotMatch(gameStart.content, /build a playable code-placeholder prototype first/i);
  assert.doesNotMatch(gameStart.content, /Two clear pause choices/i);
  assert.match(gameStart.content, /Do \*\*not\*\* proactively offer or fall back to code-placeholder assets to bypass official multimodal generation/i);
  assert.match(gameStart.content, /\*\*Audio & BGM\*\*[\s\S]*game-audio\.md/);
  assert.match(gameStart.content, /BGM-only generation does not upgrade/);

  // Shared gameAssetInstructions stays aligned with Kernel v2 (read-only discovery first + mandatory sign-in/subscription handoff)
  assert.doesNotMatch(gameAssetInstructions, /Pure code-driven gameplay-first games.*without calling/);
  assert.doesNotMatch(gameAssetInstructions, /do not call (?:openmotion_open_preview|opendesign_present)/);
  assert.doesNotMatch(gameAssetInstructions, /build a playable code-placeholder prototype first/i);
  assert.doesNotMatch(gameAssetInstructions, /Pause in one turn with two clear choices/i);
  assert.match(gameAssetInstructions, /do not proactively offer or fall back to code-placeholder assets to bypass official multimodal generation/i);
  assert.match(gameAssetInstructions, /read-only live capability discovery first/);
  assert.match(gameAssetInstructions, /orthographic 3-view turnaround images into Image-to-3D/);
  assert.match(gameAssetInstructions, /agent_media_signed_out.*MUST call opendesign_present/);
  assert.match(gameAssetInstructions, /agent_media_upgrade_free.*agent_media_upgrade_go.*MUST call opendesign_present/);
  assert.match(gameAssetInstructions, /requires subscribing to OpenDesign Plus/);
  assert.match(gameAssetInstructions, /looping BGM/);

  const anim3d = await getWorkflow('animation', 'game');
  assert.match(anim3d.content, /orthographic 3-view turnaround/);

  const playable = await getWorkflow('playable', 'game');
  assert.match(playable.content, /looping background music bed/);
  assert.match(playable.content, /\/motion-api\/assets\/<assetId>\/versions\/<versionId>\/media/);
  assert.match(playable.content, /Audio & looping BGM/);
  assert.doesNotMatch(playable.content, /A quiet 8–16 bar loop is optional/);
  assert.doesNotMatch(playable.content, /One self-contained file/);

  const audio = await getWorkflow('audio', 'game');
  assert.match(audio.content, /"action":"inspect","modality":"audio"/);
  assert.match(audio.content, /## Web Audio BGM fallback/);
  assert.match(audio.content, /ctx\.currentTime/);

  const rubric = await getWorkflow('review', 'game');
  assert.match(rubric.content, /looping BGM/);

  // High cohesion, low coupling: SKILL.md stays concise (UTF-8 byte budget), schemas align with live tool definitions,
  // MRAID dual-gate stays intact, cloud-publish safety rules stay present, Codex/Claude prompts stay aligned,
  // and specialist reference docs stay decoupled (zero sibling links or sibling section refs).
  const gameStartBytes = Buffer.byteLength(gameStart.content, 'utf8');
  assert.ok(gameStartBytes <= 14000, `openmotion-game/SKILL.md exceeds cohesive router size budget (${gameStartBytes} UTF-8 bytes)`);

  const { phase1Tools } = await import('../shared/phase1-tools.ts');
  const { capabilityDiscoverTool } = await import('../shared/capability-tools.ts');
  const mediaUseTool = phase1Tools.find(tool => tool.name === 'openmotion_media_use') as { inputSchema: { properties: { modality: { enum: string[] } } } } | undefined;
  assert.ok(mediaUseTool, 'openmotion_media_use schema must exist');
  const mediaUseModalities = mediaUseTool.inputSchema.properties.modality.enum;
  const discoverModalities = (capabilityDiscoverTool.inputSchema as { properties: { modality: { enum: string[] } } }).properties.modality.enum;
  assert.ok(!mediaUseModalities.includes('3d'), 'openmotion_media_use modality enum must not silently claim 3d support');
  assert.ok(discoverModalities.includes('3d'), 'openmotion_capability_discover modality enum must support 3d');
  assert.match(gameStart.content, /openmotion_capability_discover\([^)]*modality:\s*"3d"|openmotion_capability_discover\([^)]*modality="3d"/, 'openmotion-game/SKILL.md must route 3D discovery via openmotion_capability_discover');
  assert.doesNotMatch(gameStart.content, /openmotion_media_use\([^)]*modality\s*[:=]\s*["']3d["']/, 'openmotion-game/SKILL.md must never pass modality "3d" to openmotion_media_use');
  assert.doesNotMatch(gameStart.content, /\(\+\s*["']3d["']\s+on 3D briefs\)/, 'openmotion-game/SKILL.md must not imply passing "3d" into openmotion_media_use');
  assert.doesNotMatch(gameStart.content, /refreshAccount\s*[:=]\s*true/, 'openmotion-game/SKILL.md must not reference nonexistent refreshAccount parameter on openmotion_media_use');
  assert.match(gameAssetInstructions, /opendesign_discover\([^)]*target="capabilities",\s*modality="3d"/, 'shared/game-contract.ts#gameAssetInstructions must route 3D discovery via opendesign_discover(target="capabilities", modality="3d")');
  assert.doesNotMatch(gameAssetInstructions, /openmotion_(?:game|media|assets|open|capability|present)/, 'shared/game-contract.ts#gameAssetInstructions must not emit legacy openmotion_* tool names');
  assert.doesNotMatch(gameAssetInstructions, /openmotion:\/\//, 'shared/game-contract.ts#gameAssetInstructions must use opendesign:// workflow URIs');

  // Playable ad MRAID dual-gate invariant: execute the documented lifecycle snippet directly against a mock MRAID container.
  assert.match(playable.content, /mraidReady\s*&&\s*mraidViewable/);
  assert.match(playable.content, /Skip loop simulation, level timer, and player input/);
  const snippetMatch = playable.content.match(/```js\n([\s\S]*?)\n```/);
  assert.ok(snippetMatch, 'game-playable-ad.md must include executable lifecycle snippet');
  {
    const mraidListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const docListeners = new Map<string, Array<() => void>>();
    const winListeners = new Map<string, Array<() => void>>();
    let nowMs = 1000;
    let lastFrameTs = 0;
    let audioPaused = false;
    let startedCount = 0;
    let state = 'loading';
    let viewable = false;
    const mockWindow = {
      mraid: {
        getState: () => state,
        isViewable: () => viewable,
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          const list = mraidListeners.get(ev) ?? [];
          list.push(fn);
          mraidListeners.set(ev, list);
        },
      },
      addEventListener: (ev: string, fn: () => void) => {
        const list = winListeners.get(ev) ?? [];
        list.push(fn);
        winListeners.set(ev, list);
      },
      parent: null as unknown,
      open: () => {},
    };
    mockWindow.parent = mockWindow;
    const mockDocument = {
      hidden: false,
      addEventListener: (ev: string, fn: () => void) => {
        const list = docListeners.get(ev) ?? [];
        list.push(fn);
        docListeners.set(ev, list);
      },
    };
    const emitMraid = (ev: string, ...args: unknown[]) => { for (const fn of mraidListeners.get(ev) ?? []) fn(...args); };
    const emitDoc = (ev: string) => { for (const fn of docListeners.get(ev) ?? []) fn(); };
    const emitWin = (ev: string) => { for (const fn of winListeners.get(ev) ?? []) fn(); };
    const runner = new Function(
      'window', 'document', 'navigator', 'performance', 'L', 'sfx', 'setAudioPaused', 'getLastFrameTs', 'setLastFrameTs',
      `let lastFrameTs = getLastFrameTs();\n${snippetMatch[1]}\nreturn { pauseReasons, whenAdVisible, getLastFrameTs: () => lastFrameTs };`,
    );
    const harness = runner(
      mockWindow,
      mockDocument,
      { userAgent: '' },
      { now: () => nowMs },
      { config: { store: { ios: '', android: '' } } },
      () => {},
      (p: boolean) => { audioPaused = p; },
      () => lastFrameTs,
      (v: number) => { lastFrameTs = v; },
    ) as { pauseReasons: Set<string>; whenAdVisible: (start: () => void) => void; getLastFrameTs: () => number };

    harness.whenAdVisible(() => { startedCount++; });
    assert.equal(harness.pauseReasons.has('container'), true, 'loading MRAID must start paused');
    assert.equal(startedCount, 0);
    viewable = true;
    emitMraid('viewableChange', true);
    assert.equal(harness.pauseReasons.has('container'), true, 'viewableChange(true) before ready must stay paused');
    assert.equal(audioPaused, true);
    assert.equal(startedCount, 0);
    state = 'default';
    nowMs = 2000;
    emitMraid('ready');
    assert.equal(harness.pauseReasons.size, 0, 'ready after viewableChange(true) must unpause container');
    assert.equal(audioPaused, false);
    assert.equal(startedCount, 1);
    assert.equal(harness.getLastFrameTs(), 2000);
    emitMraid('viewableChange', false);
    mockDocument.hidden = true;
    emitDoc('visibilitychange');
    emitWin('blur');
    assert.deepEqual([...harness.pauseReasons].sort(), ['blur', 'container', 'page']);
    emitMraid('viewableChange', true);
    assert.equal(harness.pauseReasons.size > 0, true);
    emitWin('focus');
    assert.equal(harness.pauseReasons.size > 0, true);
    nowMs = 9500;
    mockDocument.hidden = false;
    emitDoc('visibilitychange');
    assert.equal(harness.pauseReasons.size, 0);
    assert.equal(audioPaused, false);
    assert.equal(harness.getLastFrameTs(), 9500);
    assert.equal(startedCount, 1);
  }

  // PR #246 intent-precedence & cloud-publish safety guards + cross-layer alignment (Codex & Claude checked separately)
  assert.match(gameStart.content, /non-binding/);
  assert.match(gameStart.content, /playableAd=false/);
  assert.match(playable.content, /non-binding/);
  assert.match(gameStart.content, /Publish-safe media[\s\S]*startsWith\('\/'\)/);
  assert.match(gameStart.content, /never `<form>` `submit`/);
  assert.match(gameStart.content, /original\/local art.*still uses multimodal generation/i);
  assert.match(gameStart.content, /new Image\(\)/);
  assert.match(gameStart.content, /never finish in `draft`\/`building`/);
  assert.doesNotMatch(gameStart.content, /seedream-5\.0-flash|gpt-image-2\.6-flare/);
  assert.match(gameStart.content, />=\s*5 generated visual\/3D assets/);
  const gameGates = await getWorkflow('gates', 'game');
  assert.match(gameGates.content, />=\s*5`?\s*generated visual\/3D assets/);
  assert.doesNotMatch(gameGates.content, /\b4\+\s*generated/);
  assert.match(gameAssetInstructions, /3–4 cohesive visuals/);
  assert.doesNotMatch(gameAssetInstructions, /1–2 focal images/);
  assert.match(gameAssetInstructions, /startsWith\("\/"\)/);

  const superAgentSource = await readFile(new URL('../gateway/super-agent.ts', import.meta.url), 'utf8');
  const codexStart = superAgentSource.indexOf('export const SUPER_AGENT_INSTRUCTIONS =');
  const claudeStart = superAgentSource.indexOf('export const CLAUDE_SUPER_AGENT_INSTRUCTIONS =');
  assert.ok(codexStart >= 0 && claudeStart > codexStart, 'both Super Agent instruction constants must exist');
  const codexPrompt = superAgentSource.slice(codexStart, claudeStart);
  const claudePrompt = superAgentSource.slice(claudeStart);
  for (const [label, prompt] of [['Codex', codexPrompt], ['Claude', claudePrompt]] as const) {
    assert.doesNotMatch(prompt, /no extra cosmetic rewrite\/playtest loops/, `${label} must not carry V1 polish ban`);
    assert.doesNotMatch(prompt, /visuals may stay lightweight/, `${label} must not contradict playable-ad visual guidance`);
    assert.match(prompt, /allow at most 1 focused visual\/cohesion\/onboarding polish pass/, `${label} must align with V2 polish pass`);
    assert.match(prompt, /without startsWith\('\/'\) guards/, `${label} must align with cloud-publish asset loading guard`);
    assert.match(prompt, /\$\{gameIntentPrecedenceInstructions\}/, `${label} must keep PR #246 intent precedence`);
    assert.match(prompt, /\$\{wechatPublishInstructions\}/, `${label} must keep PR #246 WeChat publish contract`);
    assert.match(prompt, /\$\{gameSdkAndPlaygamaInstructions\}/, `${label} must route OpenDesignGameSDK and Playgama workflows`);
  }
  assert.match(superAgentSource, /const gameSdkAndPlaygamaInstructions =[\s\S]*id="game\/sdk"[\s\S]*id="game\/playgama"/);

  const gameSdk = await getWorkflow('sdk', 'game');
  assert.match(gameSdk.content, /window\.OpenDesignGameSDK/);
  for (const code of ['AD001', 'AD002', 'AD003', 'AD004']) {
    assert.match(gameSdk.content, new RegExp(`\\b${code}\\b`), `game-sdk.md must document ${code}`);
  }
  assert.match(gameSdk.content, /window\.__OM_ADS_TEST__/);
  assert.match(gameSdk.content, /"ads"\s*:\s*\{/);

  const opendesignGameStart = await readFile(new URL('opendesign/references/game/start.md', skillRoot), 'utf8');
  assert.match(opendesignGameStart, /opendesign:\/\/workflow\/game\/sdk/);
  assert.match(opendesignGameStart, /opendesign:\/\/workflow\/game\/playgama/);
  assert.match(opendesignGameStart, /"playgama"/);
  // Read-only game consultation grounding, search resilience, localized titles, and anti-leakage (G-04/G-05/G-06)
  assert.match(opendesignGameStart, /opendesign_catalog\(kind="templates"/);
  assert.match(opendesignGameStart, /action="get"/);
  assert.match(opendesignGameStart, /APK/i);
  assert.match(opendesignGameStart, /0 hits/i);
  assert.match(opendesignGameStart, /paged/i);
  assert.match(opendesignGameStart, /official localized title/i);
  assert.match(opendesignGameStart, /only when the user actually asks for multiplayer or paid generation/i);
  const gameLookupDoc = await readFile(new URL('openmotion-game/references/game-lookup.md', skillRoot), 'utf8');
  for (const [label, doc] of [
    ['opendesign/references/game/start.md', opendesignGameStart],
    ['openmotion-game/SKILL.md', gameStart.content],
    ['openmotion-game/references/game-lookup.md', gameLookupDoc],
  ] as const) {
    assert.doesNotMatch(doc, /Little Prince|Beardie Craft|小王子|胡子大叔/i, `${label} must stay general without hardcoded game titles`);
  }
  assert.match(gameLookupDoc, /opendesign_catalog\(kind="templates", action="search", studio="game"/);
  assert.match(gameLookupDoc, /action="get"/);
  assert.match(gameLookupDoc, /APK/i);
  assert.match(gameLookupDoc, /official localized/i);

  // Specialist reference docs stay decoupled (zero sibling links or sibling section refs).
  const findSiblingRefLinks = (body: string, relFile: string): string[] => {
    const hits = new Set<string>();
    const docId = `skills/${relFile}`;
    for (const ref of workflowReferences(body, docId)) {
      if (ref.documentId.startsWith('skills/openmotion-game/references/') && ref.documentId !== docId) {
        hits.add(`${relFile} -> ${ref.documentId} (runtime)`);
      }
    }
    for (const rawTarget of markdownHrefs(body)) {
      const rawPath = rawTarget.split('#')[0];
      if (!rawPath || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(rawPath) || rawPath.startsWith('/')) continue;
      let decoded = rawPath;
      try { decoded = decodeURIComponent(rawPath); } catch {}
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), decoded));
      if (resolved.startsWith('openmotion-game/references/') && resolved !== relFile) {
        hits.add(`${relFile} -> ${resolved}`);
      }
    }
    return [...hits];
  };
  const refsDir = new URL('openmotion-game/references/', skillRoot);
  for (const name of await readdir(refsDir)) {
    if (!name.endsWith('.md')) continue;
    const relFile = `openmotion-game/references/${name}`;
    const body = await readFile(new URL(name, refsDir), 'utf8');
    assert.deepEqual(findSiblingRefLinks(body, relFile), [], `${relFile} must stay decoupled from sibling reference docs`);
    const siblingSectionRefs = [
      ...[...body.matchAll(/section\s*=\s*["']([^"']+)["']/g)].map(m => m[1]),
      ...[...body.matchAll(/openmotion:\/\/workflow\/game\/([a-z0-9_-]+)/gi)].map(m => m[1]),
    ].filter(sec => sec !== 'start');
    assert.deepEqual(siblingSectionRefs, [], `${relFile} must not cross-reference sibling workflow sections`);
  }
});

test('game, media, and video skills align spend consent with host-managed controls and drop upfront local publication questions', async () => {
  const gameStart = await getWorkflow('start', 'game');
  const gameGates = await getWorkflow('gates', 'game');
  const mediaStart = await getWorkflow('start', 'media');
  const mediaMaterials = await getWorkflow('materials', 'media');
  const mediaPlanning = await getWorkflow('planning', 'media');
  const videoRecreate = await getWorkflow('start', 'recreate');

  // Local-market publication is no longer an upfront blocking question before building.
  assert.doesNotMatch(gameStart.content, /Ask \*\*at most two short questions\*\* only when missing: local-market publication consent/);
  assert.match(gameStart.content, /Do \*\*not\*\* ask upfront for local-market publication consent/);
  assert.match(gameStart.content, /call `openmotion_game_publish` only when the user explicitly asks to publish/);

  // Studio / host-managed generation consent skips redundant text spend prompts across game, media, and video skills.
  assert.match(gameStart.content, /skip inside Studio or any host that manages generation consent/i);
  assert.match(gameGates.content, /skip if already granted or managed by Studio\/host generation consent settings/i);
  assert.match(mediaStart.content, /Inside Studio or any host that manages multimodal generation consent automatically via workspace settings or a built-in approval card, skip redundant text spend-consent prompts/i);
  assert.match(mediaMaterials.content, /when not already managed by Studio\/host generation consent settings/i);
  assert.match(mediaPlanning.content, /unless already managed by Studio\/host generation consent settings/i);
  assert.match(videoRecreate.content, /skip this text question when Studio\/host generation consent settings already manage approval/i);

  // External MCP hosts without built-in approval controls still keep single batched spend approval,
  // and sign-in / Plus upgrade / low-balance onboarding handoffs remain unchanged.
  assert.match(mediaStart.content, /In external MCP hosts without built-in generation approval controls[\s\S]*ask whether they agree to spend/i);
  assert.match(mediaStart.content, /keep sign-in, OpenDesign Plus upgrade, and low-balance setup handoffs unchanged/i);
  assert.match(gameStart.content, /agent_media_balance_low/);
});

test('thin routers obey size budget, isolate model scaffolding, and video helpers self-locate', async () => {
  for (const thin of ['openmotion/SKILL.md', 'openmotion-video/SKILL.md']) {
    const body = await readFile(new URL(thin, skillRoot), 'utf8');
    assert.ok(body.length <= 8000, `${thin} exceeds thin-router size budget`);
  }
  const videoRouter = await readFile(new URL('openmotion-video/SKILL.md', skillRoot), 'utf8');
  assert.match(videoRouter, /<!-- model-scaffolding:[^>]+-->[\s\S]*<!-- \/model-scaffolding -->/);
  const scriptsDir = new URL('openmotion-video/scripts/', skillRoot);
  for (const name of await readdir(scriptsDir)) {
    if (!/\.(?:[cm]?js|ts|py)$/.test(name)) continue;
    const text = await readFile(new URL(name, scriptsDir), 'utf8');
    assert.doesNotMatch(text, /skills\/openmotion-(?:director|production|recreate|template-to-video|video-to-template)\b/, name);
  }
});

test('native preview guidance handles OAuth workspace recovery in a built-in browser', async () => {
  const native = await getWorkflow('native');
  assert.match(native.content, /Auth\/workspace gate in built-in browser/);
  assert.match(native.content, /do not misreport the project as broken or loop on retries/);
  assert.match(native.content, /Never volunteer this cookie-isolation detail unprompted/);
});
