import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { lintProjectInMemory } from '../../src/studio/engine/lint-project.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';

function textRecord(filePath: string, content: string, mimeType: string) {
  return {
    path: filePath,
    blobScope: 'workspace' as const,
    sha256: createHash('sha256').update(content).digest('hex'),
    sizeBytes: Buffer.byteLength(content),
    mimeType,
    isText: true,
    updatedAt: new Date(),
  };
}

describe('lintProjectInMemory missing local script and stylesheet references', () => {
  it('flags missing local scripts and stylesheets in root and <template> sub-compositions while ignoring present/remote/root paths', async () => {
    const indexHtml = `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="styles/missing.css">
    <link rel="stylesheet" href="styles/present.css">
    <link rel="stylesheet" href="https://cdn.example.com/theme.css">
    <script src="assets/film.js"></script>
    <script src="assets/present.js"></script>
    <script src="https://cdn.example.com/lib.js"></script>
    <script src="/static/runtime.js"></script>
  </head>
  <body>
    <div id="root" data-composition-id="root" data-width="1920" data-height="1080" data-fps="30" data-duration="5">
      <div id="scene" data-composition-id="scene" data-composition-src="compositions/scene.html" data-start="0" data-duration="5" data-track-index="0"></div>
    </div>
  </body>
</html>`;
    const sceneHtml = `<template>
  <link rel="stylesheet" href="../styles/sub-missing.css">
  <script src="../assets/sub-missing.js"></script>
  <script src="../assets/present.js"></script>
  <div id="scene-root" data-composition-id="scene" data-width="1920" data-height="1080" data-fps="30" data-duration="5" data-no-timeline></div>
</template>`;
    const presentJs = 'window.renderFilm = () => {};';
    const presentCss = 'body { margin: 0; }';

    const virtual = new InMemoryVirtualProject({
      projectId: 'proj-missing-script',
      projectName: 'Missing Script Lint Test',
      revision: 'c'.repeat(64),
      files: [
        textRecord('index.html', indexHtml, 'text/html; charset=utf-8'),
        textRecord('compositions/scene.html', sceneHtml, 'text/html; charset=utf-8'),
        textRecord('assets/present.js', presentJs, 'application/javascript; charset=utf-8'),
        textRecord('styles/present.css', presentCss, 'text/css; charset=utf-8'),
      ],
      textContents: {
        'index.html': indexHtml,
        'compositions/scene.html': sceneHtml,
        'assets/present.js': presentJs,
        'styles/present.css': presentCss,
      },
    });

    const lint = await lintProjectInMemory(virtual);
    const missingFindings = lint.findings.filter((f) => f.code === 'missing_local_asset');
    assert.equal(missingFindings.length, 4, JSON.stringify(missingFindings));
    assert.ok(missingFindings.every((f) => f.severity === 'error'));
    const combined = missingFindings.map((f) => `${f.file ?? ''}:${f.message}`).join('\n');
    assert.match(combined, /index\.html:.*assets\/film\.js/);
    assert.match(combined, /index\.html:.*styles\/missing\.css/);
    assert.match(combined, /compositions\/scene\.html:.*\.\.\/assets\/sub-missing\.js/);
    assert.match(combined, /compositions\/scene\.html:.*\.\.\/styles\/sub-missing\.css/);
    assert.doesNotMatch(combined, /assets\/present\.js|styles\/present\.css|cdn\.example\.com|\/static\/runtime\.js/);
    assert.equal(lint.blocksRender, true);
  });
});
