import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pptxMod from 'pptxgenjs';
import { browserExecutable } from '../browser.ts';
import {
  DesignError,
  DesignProjects,
  designHttp,
  dispatchDesignTool,
  inspectPptxBuffer,
  safeDesignExportBasename,
} from '../design-projects.ts';
import { Phase1Service } from '../phase1.ts';
import { startServer } from '../server.ts';
import { WorkspaceStore } from '../workspace.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import { pluginRoot } from '../hyperframes.ts';

const PptxGenJS = ((pptxMod as any).default ?? pptxMod) as new () => any;

async function tempDesignContext() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-design-verify-'));
  const store = new WorkspaceStore(dir);
  const service = new DesignProjects(dir);
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4321',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  return {
    dir,
    store,
    service,
    phase1,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test('safeDesignExportBasename preserves Unicode CJK titles and strips path-unsafe characters', () => {
  assert.equal(safeDesignExportBasename('AI产品发布0'), 'AI产品发布0');
  assert.equal(safeDesignExportBasename('AI 商业计划书 2026'), 'AI-商业计划书-2026');
  assert.equal(safeDesignExportBasename('日本語プレゼン: 第1回'), '日本語プレゼン-第1回');
  assert.equal(safeDesignExportBasename('한국어 기획안 / 최종본?'), '한국어-기획안-최종본');
  assert.equal(safeDesignExportBasename('../../../etc/passwd'), 'etc-passwd');
  assert.equal(safeDesignExportBasename('///:::***???'), 'design-project');
  assert.equal(safeDesignExportBasename('CON'), 'design-project');
  assert.equal(safeDesignExportBasename('..'), 'design-project');
  assert.equal(safeDesignExportBasename('Report\x00\n<draft>|v1'), 'Report-draft-v1');
});

test('inspectPptxBuffer validates 10-slide 16:9 PPTX speaker notes, missing notes, empty slides, and non-16:9 ratio', async () => {
  // 1. Valid 10-slide 16:9 PPTX with speaker notes on all 10 slides.
  const fullDeck = new PptxGenJS();
  fullDeck.layout = 'LAYOUT_WIDE';
  for (let i = 1; i <= 10; i++) {
    const slide = fullDeck.addSlide();
    slide.addText(`Slide ${i}: Key Insight`, { x: 0.8, y: 0.8, w: 10, h: 1 });
    slide.addNotes(`Speaker notes for slide ${i}: emphasize milestone ${i}.`);
  }
  const fullBuf = Buffer.from(await fullDeck.write({ outputType: 'nodebuffer' }));
  const fullAudit = inspectPptxBuffer(fullBuf, { filename: 'AI商业计划书.pptx' });
  assert.equal(fullAudit.ok, true, `Expected valid 10-slide PPTX, got issues: ${fullAudit.issues.join('; ')}`);
  assert.equal(fullAudit.validZip, true);
  assert.equal(fullAudit.slideCount, 10);
  assert.equal(fullAudit.dimensions?.is16x9, true);
  assert.equal(fullAudit.notesSlideCount, 10);
  assert.equal(fullAudit.notesCoverage, 1);
  assert.deepEqual(fullAudit.missingNotesSlides, []);
  assert.deepEqual(fullAudit.emptySlides, []);

  // 2. 10-slide 16:9 PPTX missing speaker notes on slides 3 and 7 (pptxgenjs still writes empty notesSlide XML files).
  const missingNotesDeck = new PptxGenJS();
  missingNotesDeck.layout = 'LAYOUT_WIDE';
  for (let i = 1; i <= 10; i++) {
    const slide = missingNotesDeck.addSlide();
    slide.addText(`Slide ${i}`, { x: 1, y: 1, w: 8, h: 1 });
    if (i !== 3 && i !== 7) slide.addNotes(`Talking points for slide ${i}`);
  }
  const missingNotesBuf = Buffer.from(await missingNotesDeck.write({ outputType: 'nodebuffer' }));
  const missingAudit = inspectPptxBuffer(missingNotesBuf);
  assert.equal(missingAudit.ok, false);
  assert.equal(missingAudit.slideCount, 10);
  assert.equal(missingAudit.notesSlideFileCount, 10);
  assert.equal(missingAudit.notesSlideCount, 8);
  assert.deepEqual(missingAudit.missingNotesSlides, [3, 7]);
  assert.ok(missingAudit.issues.some(issue => issue.includes('3, 7')));

  // 3. Non-16:9 PPTX with an empty slide fails both aspect ratio and empty-slide checks.
  const badRatioDeck = new PptxGenJS();
  badRatioDeck.layout = 'LAYOUT_4x3';
  const s1 = badRatioDeck.addSlide();
  s1.addText('Cover', { x: 1, y: 1, w: 6, h: 1 });
  s1.addNotes('Cover note');
  const s2 = badRatioDeck.addSlide();
  s2.addNotes('Empty slide note');
  const badRatioBuf = Buffer.from(await badRatioDeck.write({ outputType: 'nodebuffer' }));
  const badRatioAudit = inspectPptxBuffer(badRatioBuf);
  assert.equal(badRatioAudit.ok, false);
  assert.equal(badRatioAudit.dimensions?.is16x9, false);
  assert.deepEqual(badRatioAudit.emptySlides, [2]);
  assert.ok(badRatioAudit.issues.some(issue => issue.includes('16:9')));
  assert.ok(badRatioAudit.issues.some(issue => issue.includes('empty slide')));

  // 4. Corrupt ZIP returns validZip=false cleanly.
  const corruptAudit = inspectPptxBuffer(Buffer.from('not-a-pptx'));
  assert.equal(corruptAudit.ok, false);
  assert.equal(corruptAudit.validZip, false);
});

test('design.verify detects 1280px horizontal overflow, console errors, broken images, verifies interaction steps, preserves isolation, and passes after fix', { timeout: 90_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { dir, service, phase1, cleanup } = await tempDesignContext();
  let probeHits = 0;
  const probeServer = http.createServer((_req, res) => {
    probeHits++;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ssrf-hit');
  });
  await new Promise<void>(resolve => probeServer.listen(0, '127.0.0.1', () => resolve()));
  const probeOrigin = `http://127.0.0.1:${(probeServer.address() as { port: number }).port}`;

  try {
    const created = await service.create({
      requestId: 'verify-proto-create',
      scenario: 'prototype',
      title: 'Overflow & Interaction Prototype',
    });

    // Broken version: 1600px element overflows 1280px viewport + runtime console error + broken local image + SSRF probe.
    const broken = await service.write(created.id, {
      requestId: 'verify-proto-broken',
      expectedRevision: created.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; }
    body { font-family: system-ui, sans-serif; padding: 24px; background: #0f1115; color: #fff; }
    .wide-banner { width: 1520px; height: 80px; background: #ef4444; }
  </style>
</head>
<body>
  <div class="wide-banner" id="overflow-box">Too wide for 1280px</div>
  <img id="missing-img" src="./does-not-exist.png" alt="Missing graphic" width="120" height="80" />
  <script>
    console.error('Simulated design runtime failure');
    fetch('${probeOrigin}/ssrf-probe').catch(() => {});
  </script>
</body>
</html>`,
      }],
      summary: 'Broken layout with overflow and console error',
    });

    const failedReport = await phase1.call('openmotion_design_verify', {
      projectId: created.id,
      viewports: [{ width: 1280, height: 800, label: 'desktop' }],
    });
    assert.equal(failedReport.ok, false);
    assert.equal(failedReport.passed, false);
    assert.equal(failedReport.overflowX, true);
    assert.ok(failedReport.maxOverflowDeltaPx >= 200, `Expected >=200px overflow delta, got ${failedReport.maxOverflowDeltaPx}`);
    assert.equal(failedReport.viewports[0].overflowX, true);
    assert.ok(failedReport.viewports[0].overflowingSelectors.some((s: string) => s.includes('#overflow-box')));
    assert.ok(failedReport.consoleErrors.some((msg: string) => msg.includes('Simulated design runtime failure')));
    assert.ok(failedReport.brokenImages.some((img: { src: string }) => img.src.includes('does-not-exist.png')));
    assert.equal(probeHits, 0, 'design.verify must maintain PR #344 SSRF network isolation');
    assert.ok(failedReport.blockedExternalResourceCount >= 1);

    // Diagnostic screenshots and contact sheet MUST exist outside the project source tree.
    assert.ok(existsSync(failedReport.contactSheetPath), 'contactSheetPath must exist on disk');
    const sheetBytes = await readFile(failedReport.contactSheetPath);
    assert.deepEqual(sheetBytes.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'contactSheetPath must be a valid PNG');
    assert.ok(!failedReport.contactSheetPath.startsWith(service.projectDir(created.id) + path.sep), 'contactSheetPath must NOT live inside project source tree');
    const hydratedBeforeFix = await service.get(created.id);
    assert.ok(!hydratedBeforeFix.files.some(f => f.path.includes('contact-sheet') || f.path.includes('diagnostics')));

    // Fix the layout, remove errors, and add interactive form controls.
    await service.write(created.id, {
      requestId: 'verify-proto-fixed',
      expectedRevision: broken.project.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    * { box-sizing: border-box; margin: 0; }
    body { font-family: system-ui, sans-serif; padding: 24px; background: #0f1115; color: #f4f5f7; }
    main { max-width: 100%; display: grid; gap: 16px; }
    input, select, button { padding: 8px 12px; font-size: 14px; max-width: 100%; }
    #result { padding: 12px; border-radius: 8px; background: #1e293b; }
  </style>
</head>
<body>
  <main>
    <h1>Responsive Pricing Planner</h1>
    <input id="team-name" type="text" placeholder="Team name" />
    <select id="plan-tier">
      <option value="starter">Starter</option>
      <option value="pro">Pro</option>
    </select>
    <button id="apply-btn" type="button">Apply</button>
    <div id="result" hidden></div>
  </main>
  <script>
    document.getElementById('apply-btn').addEventListener('click', () => {
      const name = document.getElementById('team-name').value;
      const tier = document.getElementById('plan-tier').value;
      const out = document.getElementById('result');
      out.textContent = name + ' · ' + tier.toUpperCase();
      out.hidden = false;
    });
  </script>
</body>
</html>`,
      }],
      summary: 'Fix overflow and add interactive form',
    });

    // Verify via Kernel v2 opendesign_verify(studio="design", verifier="verify") across desktop + mobile + steps!
    const cleanReport: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'verify',
      viewports: [
        { width: 1280, height: 768, label: 'desktop' },
        { width: 390, height: 844, label: 'mobile' },
      ],
      steps: [
        { type: 'fill', selector: '#team-name', value: 'Acme Studio', label: 'Enter team name' },
        { type: 'select', selector: '#plan-tier', value: 'pro', label: 'Pick Pro tier' },
        { type: 'click', selector: '#apply-btn', label: 'Apply plan' },
        { type: 'wait', selector: '#result', ms: 2000 },
        { type: 'assertSelector', selector: '#result', textContains: 'Acme Studio · PRO' },
        { type: 'assertNoOverflow' },
      ],
    });
    assert.equal(cleanReport.studio, 'design');
    assert.equal(cleanReport.verifier, 'verify');
    assert.equal(cleanReport.ok, true, `Expected clean pass, got issues: ${JSON.stringify(cleanReport.issues)}`);
    assert.equal(cleanReport.overflowX, false);
    assert.equal(cleanReport.maxOverflowDeltaPx, 0);
    assert.equal(cleanReport.viewports.length, 2);
    assert.equal(cleanReport.steps.length, 6);
    assert.ok(cleanReport.steps.every((s: { passed: boolean }) => s.passed));
    assert.ok(existsSync(cleanReport.contactSheetPath));
    assert.ok(cleanReport.screenshots.length >= 3, 'Expected desktop, mobile, and after-steps screenshots');
    assert.equal(probeHits, 0);
    // Ensure directory structure stays clean (project files untouched).
    assert.ok((await stat(cleanReport.contactSheetPath)).size > 1000);
    assert.ok(!cleanReport.contactSheetPath.includes(`${path.sep}projects${path.sep}`));
  } finally {
    await new Promise<void>(resolve => probeServer.close(() => resolve()));
    await cleanup();
  }
});

test('deck export preserves Chinese Unicode filenames, hides OS paths, serves safe same-origin downloads, rejects traversal, and auto-verifies PPTX via design.verify', { timeout: 90_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { dir, store, service, phase1, cleanup } = await tempDesignContext();
  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  try {
    // Chinese title that previously degraded to `ai-0.pptx`.
    const deck = await service.create({
      requestId: 'cn-deck-create',
      scenario: 'deck',
      title: 'AI产品发布0',
    });

    // Check explicit checkExportedPptx=true before exporting reports missing PPTX cleanly.
    const beforeExport = await service.verify(deck.id, { checkExportedPptx: true });
    assert.equal(beforeExport.ok, false);
    assert.equal(beforeExport.pptxAudit?.found, false);

    // Export PPTX via MCP tool dispatch.
    const exported: any = await phase1.call('openmotion_design_project', {
      action: 'export',
      projectId: deck.id,
      format: 'pptx',
    });
    assert.equal(exported.filename, 'AI产品发布0.pptx', 'Must preserve Chinese characters without degrading to ai-0.pptx');
    assert.equal('outputPath' in exported, false, 'Tool output must omit raw host OS outputPath');
    assert.ok(!JSON.stringify(exported).includes(dir), 'Serialized tool output must not leak workspace OS path');
    assert.ok(typeof exported.exportId === 'string' && exported.exportId.length === 36);
    assert.ok(typeof exported.sizeBytes === 'number' && exported.sizeBytes > 1000);
    assert.equal(
      exported.downloadUrl,
      `/motion-api/design/projects/${deck.id}/exports/${exported.exportId}?download=1`,
    );

    // Same-origin download via /motion-api/ serves exact PPTX bytes with UTF-8 RFC 5987 header.
    const dlRes = await fetch(`${origin}${exported.downloadUrl}`);
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(dlRes.headers.get('content-security-policy'), 'sandbox');
    const disposition = dlRes.headers.get('content-disposition') ?? '';
    assert.ok(disposition.startsWith('attachment;'), `Expected attachment disposition, got: ${disposition}`);
    const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(disposition);
    assert.ok(utf8Match, `Expected RFC 5987 filename* parameter, got: ${disposition}`);
    assert.equal(decodeURIComponent(utf8Match[1]), 'AI产品发布0.pptx');
    const downloadedBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.equal(downloadedBuf.length, exported.sizeBytes);
    assert.equal(downloadedBuf.subarray(0, 2).toString('utf8'), 'PK');

    // Direct /motion-api/design/exports/:exportId alias works too.
    const aliasRes = await fetch(`${origin}/motion-api/design/exports/${exported.exportId}?download=1`);
    assert.equal(aliasRes.status, 200);
    assert.equal((await aliasRes.arrayBuffer()).byteLength, exported.sizeBytes);

    // Path-traversal and cross-site attempts are strictly rejected.
    const traversalRes = await fetch(`${origin}/motion-api/design/projects/${deck.id}/exports/..%2F..%2Fprojects.json`);
    assert.equal(traversalRes.status, 400);
    const aliasTraversalRes = await fetch(`${origin}/motion-api/design/exports/..%2Fprojects.json`);
    assert.equal(aliasTraversalRes.status, 400);
    const wrongProjectRes = await fetch(`${origin}/motion-api/design/projects/00000000-0000-0000-0000-000000000000/exports/${exported.exportId}`);
    assert.equal(wrongProjectRes.status, 404);
    const crossSiteRes = await fetch(`${origin}${exported.downloadUrl}`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSiteRes.status, 403);

    // Auto-verify latest exported .pptx on deck scenario via openmotion_design_verify.
    const verified: any = await phase1.call('openmotion_design_verify', { projectId: deck.id });
    assert.equal(verified.ok, true, `Expected deck + PPTX auto-verify pass, got issues: ${JSON.stringify(verified.issues)}`);
    assert.equal(verified.pptxAudit?.ok, true);
    assert.equal(verified.pptxAudit?.matchesCurrentRevision, true);
    assert.equal(verified.pptxAudit?.staleExport, false);
    assert.equal(verified.staleExport, undefined);
    assert.equal(verified.pptxAudit?.slideCount, 3);
    assert.equal(verified.pptxAudit?.dimensions?.is16x9, true);
    assert.equal(verified.pptxAudit?.notesSlideCount, 3);
    assert.deepEqual(verified.pptxAudit?.missingNotesSlides, []);
    assert.equal(verified.pptxAudit?.filename, 'AI产品发布0.pptx');

    // Kernel v2 opendesign_studio_action(studio="design", action="export") also preserves Unicode filename and omits OS outputPath.
    const kernelExport: any = await phase1.callKernel('opendesign_studio_action', {
      studio: 'design',
      action: 'export',
      projectId: deck.id,
      params: { format: 'html' },
    });
    assert.equal(kernelExport.filename, 'AI产品发布0.html');
    assert.equal('outputPath' in kernelExport, false);
    assert.ok(kernelExport.downloadUrl.startsWith(`/motion-api/design/projects/${deck.id}/exports/`));
    const htmlDlRes = await fetch(`${origin}${kernelExport.downloadUrl}`);
    assert.equal(htmlDlRes.status, 200);
    assert.equal(decodeURIComponent(/filename\*=UTF-8''([^;\s]+)/i.exec(htmlDlRes.headers.get('content-disposition') ?? '')?.[1] ?? ''), 'AI产品发布0.html');
  } finally {
    await running.close();
    await cleanup();
  }
});

test('SuperAgent registers a downloadable workspace-file artifact card when openmotion_design_project(action=export) completes', async () => {
  const { store, cleanup } = await tempDesignContext();
  let conversations: SuperAgentConversations | null = null;
  try {
    class DesignExportRpc {
      private onNotification: (msg: any) => void;
      constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
        this.onNotification = onNotification;
      }
      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: 'thread-export-1' } };
        if (method === 'turn/start') {
          queueMicrotask(() => {
            this.onNotification({
              id: 501,
              method: 'item/tool/call',
              params: {
                callId: 'call-design-export',
                tool: 'openmotion_design_project',
                arguments: { action: 'export', projectId: '11111111-1111-1111-1111-111111111111', format: 'pptx' },
              },
            });
          });
          return { turn: { id: 'turn-export-1' } };
        }
        return {};
      }
      send(payload: any) {
        if (payload.id === 501) {
          queueMicrotask(() => {
            this.onNotification({
              method: 'turn/completed',
              params: { turn: { id: 'turn-export-1', status: 'completed' } },
            });
          });
        }
      }
      close() {}
    }

    const exportId = '22222222-2222-2222-2222-222222222222';
    const projectId = '11111111-1111-1111-1111-111111111111';
    const downloadUrl = `/motion-api/design/projects/${projectId}/exports/${exportId}?download=1`;
    const mockPhase1: any = {
      call: async (name: string) => {
        if (name === 'openmotion_design_project') {
          return {
            projectId,
            exportId,
            format: 'pptx',
            filename: 'AI产品发布0.pptx',
            mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            sizeBytes: 245760,
            bytes: 245760,
            downloadUrl,
          };
        }
        return { ok: true };
      },
    };

    conversations = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: DesignExportRpc as unknown as typeof AssetAgentRpc,
    });
    const chat = await conversations.create({ engine: 'codex', permissionMode: 'auto' });
    await conversations.start(chat.id, { requestId: 'req-exp-card-1', text: 'Export my deck to PPTX' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => mockPhase1,
    });

    const settled = await conversations.waitForChat(chat.id, AbortSignal.timeout(10_000));
    const exportArtifact = settled.artifacts.find(a => a.id === `design-export:${projectId}:${exportId}`);
    assert.ok(exportArtifact, 'SuperAgent must register a downloadable artifact card for Phase 1 design exports');
    assert.equal(exportArtifact.kind, 'workspace-file');
    assert.equal(exportArtifact.title, 'AI产品发布0.pptx');
    assert.equal(exportArtifact.downloadUrl, downloadUrl);
    assert.equal(exportArtifact.sizeBytes, 245760);
    assert.equal(exportArtifact.mimeType, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    assert.ok(!JSON.stringify(exportArtifact).includes('/Users/'));
  } finally {
    await conversations?.close();
    await cleanup();
  }
});

test('design.verify skips automatic failure on a stale exported .pptx after HTML edits while still supporting explicit stale audits', { timeout: 90_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { service, phase1, cleanup } = await tempDesignContext();
  const buildDeckHtml = (notes: string[]) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; }
    body { width: 100vw; height: 100vh; overflow: hidden; font-family: system-ui, sans-serif; background: #0f1115; color: #f8fafc; }
    .slide { display: none; width: 100%; height: 100%; padding: 48px; }
    .slide.active { display: flex; flex-direction: column; justify-content: center; gap: 16px; }
  </style>
</head>
<body>
  <section class="slide active"><h1>Slide 1: Overview</h1><p>Opening thesis</p></section>
  <section class="slide"><h1>Slide 2: Roadmap</h1><p>Quarterly milestones</p></section>
  <script id="speaker-notes" type="application/json">${JSON.stringify(notes)}</script>
  <script>
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'od:slide') {
        const slides = document.querySelectorAll('.slide');
        slides.forEach((s, i) => s.classList.toggle('active', i === e.data.index));
      }
    });
  </script>
</body>
</html>`;

  try {
    const deck = await service.create({
      requestId: 'stale-pptx-create',
      scenario: 'deck',
      title: 'Stale PPTX Deck',
    });

    // 1. Write a deck missing speaker notes on slide 2, then export .pptx at that revision.
    const missingNotesWrite = await service.write(deck.id, {
      requestId: 'stale-pptx-missing-notes',
      expectedRevision: deck.revision,
      files: [{ path: 'index.html', content: buildDeckHtml(['Slide 1 talking points', '']) }],
      summary: 'Deck missing speaker notes on slide 2',
    });

    const staleExport: any = await phase1.call('openmotion_design_project', {
      action: 'export',
      projectId: deck.id,
      format: 'pptx',
    });
    const savedRecord = await service.readExportRecord(staleExport.exportId, deck.id);
    assert.equal(savedRecord.record.projectRevision, missingNotesWrite.project.revision);

    // Verification against the exported revision auto-audits the matching .pptx and fails on missing notes.
    const beforeEditVerify: any = await phase1.call('openmotion_design_verify', { projectId: deck.id });
    assert.equal(beforeEditVerify.ok, false);
    assert.equal(beforeEditVerify.staleExport, undefined);
    assert.equal(beforeEditVerify.pptxAudit?.matchesCurrentRevision, true);
    assert.equal(beforeEditVerify.pptxAudit?.staleExport, false);
    assert.deepEqual(beforeEditVerify.pptxAudit?.missingNotesSlides, [2]);

    // 2. Edit HTML to add speaker notes on slide 2 WITHOUT re-exporting .pptx.
    await service.write(deck.id, {
      requestId: 'stale-pptx-fixed-notes',
      expectedRevision: missingNotesWrite.project.revision,
      files: [{ path: 'index.html', content: buildDeckHtml(['Slide 1 talking points', 'Slide 2 roadmap details']) }],
      summary: 'Fix missing speaker notes on slide 2',
    });

    // Automatic verification must pass cleanly on the current revision and warn about the stale .pptx instead of failing.
    const afterEditVerify: any = await phase1.call('openmotion_design_verify', { projectId: deck.id });
    assert.equal(afterEditVerify.ok, true, `Expected verify() to pass without failing on stale PPTX, got issues: ${JSON.stringify(afterEditVerify.issues)}`);
    assert.equal(afterEditVerify.passed, true);
    assert.deepEqual(afterEditVerify.issues, []);
    assert.equal(afterEditVerify.pptxAudit, undefined);
    assert.equal(afterEditVerify.staleExport, true);
    assert.deepEqual(afterEditVerify.deckHtmlAudit?.missingNotesSlides, []);
    assert.ok(
      afterEditVerify.warnings?.some((w: string) => w.includes('Skipped automatic PPTX audit') && w.includes(staleExport.exportId)),
      `Expected non-blocking stale export warning, got: ${JSON.stringify(afterEditVerify.warnings)}`,
    );

    // 3. Explicit checkExportedPptx=true and explicit exportId still audit the older export and flag it as stale.
    const explicitLatest: any = await phase1.call('openmotion_design_verify', {
      projectId: deck.id,
      checkExportedPptx: true,
    });
    assert.equal(explicitLatest.ok, false);
    assert.equal(explicitLatest.staleExport, true);
    assert.equal(explicitLatest.pptxAudit?.matchesCurrentRevision, false);
    assert.equal(explicitLatest.pptxAudit?.staleExport, true);
    assert.deepEqual(explicitLatest.pptxAudit?.missingNotesSlides, [2]);
    assert.ok(explicitLatest.warnings?.some((w: string) => w.includes('does not match the current project revision')));

    const explicitById: any = await phase1.call('openmotion_design_verify', {
      projectId: deck.id,
      exportId: staleExport.exportId,
    });
    assert.equal(explicitById.ok, false);
    assert.equal(explicitById.staleExport, true);
    assert.equal(explicitById.pptxAudit?.exportId, staleExport.exportId);
    assert.equal(explicitById.pptxAudit?.matchesCurrentRevision, false);
    assert.equal(explicitById.pptxAudit?.staleExport, true);
    assert.deepEqual(explicitById.pptxAudit?.missingNotesSlides, [2]);

    // 4. Re-exporting .pptx at the fixed revision restores automatic matching PPTX verification with a clean pass.
    const freshExport: any = await phase1.call('openmotion_design_project', {
      action: 'export',
      projectId: deck.id,
      format: 'pptx',
    });
    const finalVerify: any = await phase1.call('openmotion_design_verify', { projectId: deck.id });
    assert.equal(finalVerify.ok, true, `Expected clean pass after re-export, got issues: ${JSON.stringify(finalVerify.issues)}`);
    assert.equal(finalVerify.staleExport, undefined);
    assert.equal(finalVerify.pptxAudit?.exportId, freshExport.exportId);
    assert.equal(finalVerify.pptxAudit?.ok, true);
    assert.equal(finalVerify.pptxAudit?.matchesCurrentRevision, true);
    assert.equal(finalVerify.pptxAudit?.staleExport, false);
    assert.deepEqual(finalVerify.pptxAudit?.missingNotesSlides, []);
  } finally {
    await cleanup();
  }
});
