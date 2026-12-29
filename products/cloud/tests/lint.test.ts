import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { lintProject } from '@hyperframes/core/lint';
import { fixture } from './fixtures.ts';
import { Phase1Service } from '../phase1.ts';
import { inspectProject, pluginRoot, runHyperframes } from '../hyperframes.ts';
import { diagnoseFailedRender, type ExportLintFinding } from '../shared/export-lint-diagnostics.ts';
import { startWorkspaceStudio } from '../shared/workspace-studio.ts';
import { renderNext } from '../server.ts';
import { repairSnapshotFont } from '../shared/export-font-repair.ts';

const importedFontPath = 'assets/fonts/12345678-1234-1234-1234-123456789abc.ttf';
const importedFontRecord = { path: importedFontPath, font: { family: 'Orbitron' } };

async function addImportedFont(directory: string, records: unknown[] = [importedFontRecord]) {
  await mkdir(path.join(directory, 'assets/fonts'), { recursive: true });
  await copyFile(new URL('./fixtures/fonts/orbitron.ttf', import.meta.url), path.join(directory, importedFontPath));
  await writeFile(path.join(directory, 'motion-assets.json'), JSON.stringify(records));
}

test('Motion lint and preview reject the same structural errors as Studio before opening or rendering', () => fixture(async store => {
  let opened = 0;
  const service = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173', nativeUrl: () => undefined, openProject: async () => { opened++; },
    mutation: async task => task(), cancel: async () => {},
  });
  const project = await service.call('openmotion_create_project', { requestId: 'create', projectType: 'natural_language', title: 'Lint compatibility', requirements: 'An editable film' });
  const directory = store.projectDirectoryFor(project.projectId);
  const original = await readFile(path.join(directory, 'index.html'), 'utf8');
  const nested = '<section id="scene" data-start="0" data-duration="10" data-track-index="1"><div id="content">Nested scene</div></section>';
  const invalid = original.replace('</div>', nested + '</div>');
  const saved = await service.call('openmotion_edit_project', { projectId: project.projectId, requestId: 'invalid', expectedRevision: project.revision,
    expectedVersionId: project.currentVersionId, files: [{ path: 'index.html', content: invalid }] });
  assert.equal((await runHyperframes(pluginRoot, directory, ['lint', '.', '--json'])).code, 0, 'the upstream CLI only warns about this structure');
  const checked = await inspectProject(pluginRoot, directory, 'lint');
  const studio = await lintProject(directory, undefined, { host: 'studio' });
  assert.equal(checked.exitCode, 1);
  assert.equal(checked.result.errorCount, studio.totalErrors);
  assert.deepEqual(checked.result.findings, studio.results.flatMap(entry => entry.result.findings));
  assert.ok(checked.result.findings.some(item => item.code === 'nested_structure_needs_subcomposition' && item.severity === 'error' && item.file && item.line && item.fixHint));
  await assert.rejects(service.call('openmotion_open_preview', { projectId: project.projectId }), /PROJECT_VALIDATION_FAILED.*nested_structure_needs_subcomposition/);
  assert.equal(opened, 0);
  assert.equal(await readFile(path.join(directory, 'index.html'), 'utf8'), invalid);
  const requested = await service.call('openmotion_export_request', { projectId: project.projectId, requestId: 'export-invalid', expectedRevision: saved.revision, versionId: saved.version.versionId, audio: 'silent' });
  await renderNext(store, pluginRoot);
  const failed = await store.job(requested.job.id);
  assert.equal(failed?.state, 'failed');
  assert.match(failed?.error || '', /nested_structure_needs_subcomposition/);
  const { exportJob } = await service.call('openmotion_get_project', { projectId: project.projectId, exportJobId: requested.job.id });
  assert.equal(exportJob.versionId, saved.version.versionId);
  assert.ok(exportJob.lintFindings.some((item: ExportLintFinding) => item.code === 'nested_structure_needs_subcomposition' && item.file === 'index.html' && item.line && item.fixHint));
  const fixed = await service.call('openmotion_edit_project', { projectId: project.projectId, requestId: 'fixed', expectedRevision: saved.revision,
    expectedVersionId: saved.version.versionId, files: [
      { path: 'index.html', content: original.replace('</div>', '<div id="scene" data-composition-id="scene" data-composition-src="compositions/scene.html" data-start="0" data-duration="10" data-track-index="1"></div></div>').replace('</style>', '#main{transition:opacity 1s}</style>') },
      { path: 'compositions/scene.html', content: '<template><div id="root" data-composition-id="scene" data-width="1920" data-height="1080" data-start="0" data-duration="10" data-no-timeline>' + nested + '</div></template>' },
    ] });
  const valid = await service.call('openmotion_open_preview', fixed.previewHandoff.nextAction.arguments);
  assert.equal(valid.preflight.errorCount, 0);
  assert.ok(valid.preflight.findings.some(item => item.code === 'css_transition_used' && item.severity === 'warning'));
  assert.equal(opened, 1, 'ordinary warnings must not block the editor');
}, false));

test('Motion lint retains cancellation before starting its isolated worker', () => fixture(async store => {
  await assert.rejects(inspectProject(pluginRoot, store.projectDirectory, 'lint', AbortSignal.abort()), /COMMAND_CANCELLED/);
}));

test('post-render diagnostics inspect the selected entry under the renderer CLI policy', () => fixture(async store => {
  const directory = store.projectDirectory;
  const source = await readFile(path.join(directory, 'index.html'), 'utf8');
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(path.join(directory, 'scenes'));
  await writeFile(path.join(directory, 'scenes', 'scene.html'), source.replace(/data-width="[0-9]+"/, ''));
  const findings = await diagnoseFailedRender(pluginRoot, directory, 'scenes/scene.html');
  assert.ok(findings.some(item => item.code === 'root_missing_dimensions' && item.file === 'scenes/scene.html'));
}));

test('a single missing font declaration is repaired only with a matching imported face in the export copy', () => fixture(async store => {
  const source = store.projectDirectory;
  const file = path.join(source, 'index.html');
  const { mkdir, copyFile, writeFile } = await import('node:fs/promises');
  const { repairSnapshotFont } = await import('../shared/export-font-repair.ts');
  const original = (await readFile(file, 'utf8')).replace('</head>', '<style>p{font-family:Orbitron}</style></head>');
  await writeFile(file, original);
  const job = await store.requestExport((await store.get()).revision);
  const snapshot = store.snapshotDirectory(job.id);
  const fontPath = 'assets/fonts/12345678-1234-1234-1234-123456789abc.ttf';
  await mkdir(path.join(snapshot, 'assets/fonts'), { recursive: true });
  await copyFile(new URL('./fixtures/fonts/orbitron.ttf', import.meta.url), path.join(snapshot, fontPath));
  const index = path.join(snapshot, 'motion-assets.json');
  const record = { path: fontPath, font: { family: 'Orbitron' } };
  const lint = await inspectProject(pluginRoot, snapshot, 'lint');
  assert.equal(lint.exitCode, 1);
  await writeFile(index, JSON.stringify([record, record]));
  assert.equal(await repairSnapshotFont(pluginRoot, snapshot, lint.result.findings), false);
  await writeFile(index, JSON.stringify([record]));
  assert.equal(await repairSnapshotFont(pluginRoot, snapshot, lint.result.findings), true);
  assert.equal((await inspectProject(pluginRoot, snapshot, 'lint')).exitCode, 0);
  assert.equal(await readFile(file, 'utf8'), original);
}));

test('font shorthand uses the missing-face gate and repairs only the export copy', async t => {
  for (const [name, markup, stylesheet] of [
    ['plain', '<style>p{font:32px Orbitron}</style>', ''],
    ['weight and line height', '<style>p{font:italic 700 32px/1.2 "Orbitron",sans-serif!important}</style>', ''],
    ['inline', '<p style="font:32px Orbitron">Text</p>', ''],
    ['case and repeated declarations', '<style>p{font:32px ORBITRON}span{font:16px Orbitron}</style>', ''],
    ['external stylesheet', '<link rel="stylesheet" href="display.css">', 'p{font:32px Orbitron}'],
  ]) await t.test(name, () => fixture(async store => {
    const source = store.projectDirectory;
    const file = path.join(source, 'index.html');
    const original = (await readFile(file, 'utf8')).replace('</head>', markup + '</head>');
    await writeFile(file, original);
    if (stylesheet) await writeFile(path.join(source, 'display.css'), stylesheet);
    await addImportedFont(source);
    const job = await store.requestExport((await store.get()).revision);
    const snapshot = store.snapshotDirectory(job.id);
    const lint = await inspectProject(pluginRoot, snapshot, 'lint');
    assert.equal(lint.exitCode, 1);
    assert.equal(lint.result.errorCount, 1);
    assert.equal(lint.result.findings.find((finding: ExportLintFinding) => finding.code === 'font_family_without_font_face')?.file, 'index.html');
    assert.equal(await repairSnapshotFont(pluginRoot, snapshot, lint.result.findings), true);
    const repaired = await readFile(path.join(snapshot, 'index.html'), 'utf8');
    assert.match(repaired, /@font-face \{ font-family: "Orbitron"; src: url\("assets\/fonts\//);
    assert.match(repaired, /font-weight: 400 900; font-style: normal;/);
    const checked = await inspectProject(pluginRoot, snapshot, 'lint');
    assert.equal(checked.exitCode, 0);
    assert.equal(await repairSnapshotFont(pluginRoot, snapshot, checked.result.findings), false);
    assert.equal(await readFile(file, 'utf8'), original);
  }));
});

test('lint lists each newly missing shorthand family once and refuses a partial repair', async t => {
  for (const [name, css, families] of [
    ['two shorthand families', 'p{font:32px Orbitron}b{font:16px MissingFace}i{font:20px ORBITRON}', ['orbitron', 'missingface']],
    ['longhand and shorthand overlap', 'p{font-family:Orbitron}b{font:24px Orbitron,MissingFace}', ['orbitron', 'missingface']],
    ['grouped native finding', 'p{font-family:Orbitron,NativeFace}b{font:24px NativeFace,MissingFace}', ['orbitron, nativeface', 'missingface']],
  ] as const) await t.test(name, () => fixture(async store => {
    const source = store.projectDirectory;
    const file = path.join(source, 'index.html');
    const original = (await readFile(file, 'utf8')).replace('</head>', '<style>' + css + '</style></head>');
    await writeFile(file, original);
    await addImportedFont(source);
    const job = await store.requestExport((await store.get()).revision);
    const snapshot = store.snapshotDirectory(job.id);
    const lint = await inspectProject(pluginRoot, snapshot, 'lint');
    const missing = lint.result.findings.filter((finding: ExportLintFinding) => finding.code === 'font_family_without_font_face');
    assert.equal(lint.exitCode, 1);
    assert.equal(lint.result.errorCount, families.length);
    assert.deepEqual(missing.map((finding: ExportLintFinding) => [path.basename(finding.file || ''), finding.message.split('declaration: ')[1]?.split('. These are')[0]]),
      families.map(family => ['index.html', family]));
    assert.equal(await repairSnapshotFont(pluginRoot, snapshot, lint.result.findings), false);
    assert.equal(await readFile(path.join(snapshot, 'index.html'), 'utf8'), original);
  }));
});

test('the lint worker returns native JSON and exit status when optional font analysis fails', () => fixture(async store => {
  const directory = store.projectDirectory;
  const runtime = path.join(directory, 'test-runtime');
  const core = path.join(runtime, 'node_modules/@hyperframes/core');
  await mkdir(core, { recursive: true });
  await writeFile(path.join(core, 'lint.mjs'), 'export * from ' + JSON.stringify(import.meta.resolve('@hyperframes/core/lint')));
  await writeFile(path.join(core, 'package.json'), JSON.stringify({ exports: {
    './lint': { import: './lint.mjs' }, './fonts/embed': { import: './unavailable.mjs' },
  } }));
  const file = path.join(directory, 'index.html');
  const original = await readFile(file, 'utf8');
  for (const html of [original, original.replace(/data-width="[0-9]+"/, '')]) {
    await writeFile(file, html);
    const native = await lintProject(directory, undefined, { host: 'studio' });
    const checked = await inspectProject(runtime, directory, 'lint');
    assert.equal(checked.exitCode, html === original ? 0 : 1);
    assert.deepEqual(checked.result, { ok: native.totalErrors === 0, errorCount: native.totalErrors,
      warningCount: native.totalWarnings, infoCount: native.totalInfos, filesScanned: native.results.length,
      findings: native.results.flatMap(entry => entry.result.findings) });
  }
}));

test('font shorthand preserves declared fonts, system stacks and non-CSS text', async t => {
  for (const [name, markup, stylesheet] of [
    ['declared in HTML', `<style>@font-face{font-family:Orbitron;src:url("${importedFontPath}")}p{font:32px Orbitron}</style>`, ''],
    ['declared in a local stylesheet', '<link rel="stylesheet" href="display.css"><style>p{font:32px Orbitron}</style>', `@font-face{font-family:Orbitron;src:url("${importedFontPath}")}`],
    ['generic', '<style>p{font:32px sans-serif}</style>', ''],
    ['known alias', '<style>p{font:32px Arial}</style>', ''],
    ['comments and scripts', '<style>/* p{font:32px Orbitron} */</style><script>const example="font:32px Orbitron";</script>', ''],
  ]) await t.test(name, () => fixture(async store => {
    const file = path.join(store.projectDirectory, 'index.html');
    const original = (await readFile(file, 'utf8')).replace('</head>', markup + '</head>');
    await writeFile(file, original);
    if (stylesheet) await writeFile(path.join(store.projectDirectory, 'display.css'), stylesheet);
    await addImportedFont(store.projectDirectory);
    const lint = await inspectProject(pluginRoot, store.projectDirectory, 'lint');
    assert.equal(lint.exitCode, 0, JSON.stringify(lint.result));
    assert.equal(await repairSnapshotFont(pluginRoot, store.projectDirectory, lint.result.findings), false);
    assert.equal(await readFile(file, 'utf8'), original);
  }));
});

test('missing or ambiguous font resources fail exports with actionable lint findings', async t => {
  for (const [name, records, hint] of [
    ['missing', [], /Import the matching font resource/],
    ['missing file', [importedFontRecord], /Import the matching font resource/],
    ['missing manifest', [importedFontRecord], /Import the matching font resource/],
    ['ambiguous', [importedFontRecord, importedFontRecord], /Found 2 imported fonts/],
  ] as const) await t.test(name, () => fixture(async store => {
    const file = path.join(store.projectDirectory, 'index.html');
    const original = (await readFile(file, 'utf8')).replace('</head>', '<style>p{font:32px Orbitron}</style></head>');
    await writeFile(file, original);
    await addImportedFont(store.projectDirectory, [...records]);
    if (name === 'missing file') await unlink(path.join(store.projectDirectory, importedFontPath));
    if (name === 'missing manifest') await unlink(path.join(store.projectDirectory, 'motion-assets.json'));
    const job = await store.requestExport((await store.get()).revision, { phase1: true });
    await renderNext(store, pluginRoot);
    const failed = await store.job(job.id);
    assert.equal(failed?.state, 'failed');
    assert.equal(failed?.failureStage, 'lint');
    assert.equal(failed?.checkCode, 'font_family_without_font_face');
    assert.match(failed?.error || '', /Font family used without @font-face declaration: orbitron/);
    assert.match(failed?.lintFindings?.[0]?.fixHint || '', hint);
    assert.equal(await readFile(file, 'utf8'), original);
  }));
});

test('MCP opens a repairable preview and Studio serves its imported face under the preview base', () => fixture(async store => {
  const directory = store.projectDirectory;
  const file = path.join(directory, 'index.html');
  const html = (await readFile(file, 'utf8')).replace('</head>', '<script>const exampleClosingTag = "</head>"</script><style>p{font:32px Orbitron}</style></head>');
  await writeFile(file, html);
  await addImportedFont(directory);
  const studio = await startWorkspaceStudio(pluginRoot, store.directory, directory, 0);
  let opened = 0;
  const service = new Phase1Service(store, pluginRoot, {
    origin: () => studio.origin, nativeUrl: () => undefined, openProject: async () => { opened++; },
    mutation: async task => task(), cancel: async () => {},
  });
  try {
    const preview = await service.call('openmotion_open_preview', { projectId: store.projectId });
    assert.equal(preview.preflight.errorCount, 0);
    assert.ok(preview.preflight.findings.some(item => item.code === 'preview_uses_imported_font'));
    assert.equal(await readFile(file, 'utf8'), html);
    const url = studio.origin + '/api/projects/' + store.projectId + '/preview';
    const response = await fetch(url);
    const bundled = await response.text();
    const style = bundled.match(/@font-face\s*\{[^}]*?"Orbitron"[^}]*?url\("([^"]+)"\)/);
    assert.ok(style, 'the preview must declare the local face');
    const base = /<base href="([^"]+)"/.exec(bundled);
    assert.ok(base && base.index < style.index!, 'relative font URLs must follow the Studio preview base');
    assert.deepEqual(Buffer.from(await (await fetch(new URL(style[1], new URL(base[1], url)))).arrayBuffer()),
      await readFile(path.join(directory, importedFontPath)));
    await unlink(path.join(directory, importedFontPath));
    await assert.rejects(service.call('openmotion_open_preview', { projectId: store.projectId }), /PROJECT_VALIDATION_FAILED/);
    assert.equal(opened, 1);
  } finally { await studio.close(); }
}));

test('font shorthand retains project-wide declarations for mounted compositions', () => fixture(async store => {
  const directory = store.projectDirectory;
  const file = path.join(directory, 'index.html');
  const source = (await readFile(file, 'utf8')).replace('</head>', `<style>@font-face{font-family:Orbitron;src:url("${importedFontPath}")}</style></head>`);
  await writeFile(file, source.replace('</div>', '<div data-composition-id="scene" data-composition-src="compositions/scene.html" data-start="0" data-duration="1" data-track-index="1"></div></div>'));
  await mkdir(path.join(directory, 'compositions'), { recursive: true });
  await writeFile(path.join(directory, 'compositions/scene.html'), '<template><style>p{font:32px Orbitron}</style><div data-composition-id="scene" data-start="0" data-duration="1" data-width="640" data-height="360" data-no-timeline><p>Text</p></div></template>');
  await addImportedFont(directory);
  const lint = await inspectProject(pluginRoot, directory, 'lint');
  assert.equal(lint.exitCode, 0, JSON.stringify(lint.result));
}));

test('font shorthand repair rejects unsafe assets and unrelated errors', async t => {
  for (const variant of ['traversal', 'metadata mismatch', 'symlink', 'base URL', 'multiple families', 'unrelated error', 'selected composition']) {
    await t.test(variant, () => fixture(async store => {
      const directory = store.projectDirectory;
      const file = path.join(directory, 'index.html');
      let original = (await readFile(file, 'utf8')).replace('</head>', '<style>p{font:32px Orbitron}</style></head>');
      if (variant === 'base URL') original = original.replace('<head>', '<head><base href="/elsewhere/">');
      if (variant === 'multiple families') original = original.replace('32px Orbitron', '32px Orbitron,MissingFace');
      if (variant === 'unrelated error') original = original.replace(/data-width="\d+"/, '');
      await writeFile(file, original);
      await addImportedFont(directory);
      if (variant === 'traversal') await writeFile(path.join(directory, 'motion-assets.json'), JSON.stringify([{ ...importedFontRecord, path: '../outside.ttf' }]));
      if (variant === 'metadata mismatch') await writeFile(path.join(directory, 'motion-assets.json'), JSON.stringify([{ ...importedFontRecord, font: { family: 'DifferentFont' } }]));
      if (variant === 'symlink') {
        const linked = 'assets/fonts/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.ttf';
        await symlink(path.basename(importedFontPath), path.join(directory, linked));
        await writeFile(path.join(directory, 'motion-assets.json'), JSON.stringify([{ ...importedFontRecord, path: linked }]));
      }
      const lint = await inspectProject(pluginRoot, directory, 'lint');
      assert.notEqual(lint.exitCode, 0);
      const composition = variant === 'selected composition' ? 'scenes/other.html' : undefined;
      assert.equal(await repairSnapshotFont(pluginRoot, directory, lint.result.findings, composition), false);
      assert.equal(await readFile(file, 'utf8'), original);
    }));
  }
});
