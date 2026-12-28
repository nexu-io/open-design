import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { browserExecutable } from '../browser.ts';
import { DesignError, DesignProjects, designProjectsFor } from '../design-projects.ts';
import {
  GameError,
  GameProjects,
  buildPlaytestContactSheet,
  gameProjectsFor,
  isLightweightNonVisualGamePath,
} from '../game-projects.ts';
import { renderStandaloneBridgeScript } from '../gateway/agent-bridge-script.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { TurnTiming } from '../gateway/super-agent-timing.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { pluginRoot } from '../hyperframes.ts';
import { rpc } from '../mcp.ts';
import { Phase1Service } from '../phase1.ts';
import { distributionFiles } from '../scripts/distribution.ts';
import { MCP_HTTP_PATH } from '../shared/mcp-http.ts';
import {
  OBJECTIVE_VISUAL_DEFECT_CHECKLIST,
  VISUAL_CONTACT_SHEET_MAX_BYTES,
  VISUAL_CONTACT_SHEET_MAX_WIDTH,
  VISUAL_FIX_PASS_LIMIT,
  buildVisualVerifyToolResult,
  composeNodePngContactSheet,
  decodePngPixels,
  downscalePngBufferToFit,
  encodeRgbaPng,
  isChromiumDegradedError,
  isVisualVerifyTool,
  readImageMeta,
  toMcpContentBlocks,
} from '../shared/visual-verification.ts';
import { WorkspaceStore } from '../workspace.ts';

function makePatternPng(width: number, height: number, seed: number): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const band = ((Math.floor(x / 64) + Math.floor(y / 64) + seed) % 3);
      rgba[idx] = band === 0 ? 30 + (seed * 40) % 180 : band === 1 ? 220 : 40;
      rgba[idx + 1] = band === 1 ? 90 + (seed * 30) % 140 : band === 2 ? 200 : 50;
      rgba[idx + 2] = band === 2 ? 235 : 80 + (seed * 50) % 150;
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaPng(width, height, rgba, true);
}

/** Minimal valid JPEG bytes with SOF0 header reporting arbitrary width x height. */
function makeSyntheticJpeg(width: number, height: number, payloadBytes = 1024): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  // SOF0 marker (0xFFC0), length 11 (1 component), precision 8, height, width, 1 component
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 1;
  sof0[10] = 1;
  sof0[11] = 0x11;
  sof0[12] = 0;
  // Comment marker (0xFFFE) padding to test exact byte budgets cleanly
  const padLen = Math.max(0, payloadBytes - soi.length - sof0.length - 6);
  const chunks: Buffer[] = [soi, sof0];
  let remaining = padLen;
  while (remaining > 0) {
    const segPayload = Math.min(remaining, 60_000);
    const hdr = Buffer.alloc(4);
    hdr[0] = 0xff;
    hdr[1] = 0xfe;
    hdr.writeUInt16BE(segPayload + 2, 2);
    chunks.push(hdr, Buffer.alloc(segPayload, 0x41));
    remaining -= segPayload;
  }
  chunks.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(chunks);
}

async function withTempWorkspace<T>(fn: (ctx: { dir: string; store: WorkspaceStore; phase1: Phase1Service }) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'opengame-visual-verify-'));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4321',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  try {
    return await fn({ dir, store, phase1 });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test('ffmpeg-free contact sheet composes bounded <=1024px <=150KB sheets without ffmpeg and degrades cleanly on unreadable inputs', async () => {
  await withTempWorkspace(async ({ dir }) => {
    const shot1 = path.join(dir, 'initial.png');
    const shot2 = path.join(dir, 'post-input.png');
    const shot3 = path.join(dir, 'end-state.png');
    await writeFile(shot1, makePatternPng(1280, 720, 1));
    await writeFile(shot2, makePatternPng(1280, 720, 2));
    await writeFile(shot3, makePatternPng(1280, 720, 3));

    const sheetOut = path.join(dir, 'sheet-landscape.png');
    const sheet = await buildPlaytestContactSheet(
      [
        { label: 'initial', path: shot1 },
        { label: 'post-input', path: shot2 },
        { label: 'end-state', path: shot3 },
      ],
      sheetOut,
      { ffmpeg: '/nonexistent/ffmpeg-binary', viewport: { width: 1280, height: 720 } },
    );
    assert.ok(sheet, 'Pure-Node contact sheet must succeed without ffmpeg');
    const bytes = await readFile(sheet.path);
    const meta = readImageMeta(bytes);
    assert.ok(meta, 'Output must be a valid image');
    assert.equal(meta.mimeType, 'image/png');
    assert.ok(meta.width <= VISUAL_CONTACT_SHEET_MAX_WIDTH, `Expected width <= 1024, got ${meta.width}`);
    assert.ok(bytes.length <= VISUAL_CONTACT_SHEET_MAX_BYTES, `Expected bytes <= 150KB, got ${bytes.length}`);
    assert.match(sheet.legend, /r1c1=initial/);
    assert.match(sheet.legend, /r1c2=post-input/);
    assert.match(sheet.legend, /r2c1=end-state/);

    // Portrait contact sheet also obeys <= 1024px and <= 150KB bounds.
    const portraitShot1 = path.join(dir, 'p1.png');
    const portraitShot2 = path.join(dir, 'p2.png');
    await writeFile(portraitShot1, makePatternPng(540, 960, 4));
    await writeFile(portraitShot2, makePatternPng(540, 960, 5));
    const portraitSheet = await buildPlaytestContactSheet(
      [{ label: 'initial', path: portraitShot1 }, { label: 'post-input', path: portraitShot2 }],
      path.join(dir, 'sheet-portrait.jpg'),
      { ffmpeg: '/nonexistent/ffmpeg-binary', viewport: { width: 540, height: 960 } },
    );
    assert.ok(portraitSheet);
    assert.ok(portraitSheet.path.endsWith('.png'), 'Pure-Node fallback should align extension with PNG output');
    const portraitBytes = await readFile(portraitSheet.path);
    const portraitMeta = readImageMeta(portraitBytes);
    assert.ok(portraitMeta && portraitMeta.width <= VISUAL_CONTACT_SHEET_MAX_WIDTH);
    assert.ok(portraitBytes.length <= VISUAL_CONTACT_SHEET_MAX_BYTES);

    // Oversized PNG downscale helper fits within <= 1024px and <= 150KB.
    const oversized = makePatternPng(1600, 900, 7);
    const shrunk = downscalePngBufferToFit(oversized);
    assert.ok(shrunk && shrunk.width <= VISUAL_CONTACT_SHEET_MAX_WIDTH && shrunk.buffer.length <= VISUAL_CONTACT_SHEET_MAX_BYTES);

    // Unreadable/missing frames degrade cleanly to null without throwing.
    const missing = await buildPlaytestContactSheet(
      [{ label: 'initial', path: path.join(dir, 'missing-1.png') }, { label: 'post-input', path: path.join(dir, 'missing-2.png') }],
      path.join(dir, 'missing-sheet.png'),
    );
    assert.equal(missing, null);
  });
});

test('Default playtest() persists initial, post-input, and end-state keyframes and builds an ffmpeg-free bounded contact sheet', async t => {
  if (!await browserExecutable().catch(() => undefined)) {
    t.skip('Local Chrome is unavailable');
    return;
  }
  await withTempWorkspace(async ({ dir }) => {
    const service = new GameProjects(dir, path.join(dir, 'templates'));
    try {
      // 1. Standard game with title overlay -> active gameplay on default playtest()
      const { game: activeGame } = await service.create({ prompt: 'Default multi-frame capture game', multiplayer: false });
      await service.write(activeGame.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0;overflow:hidden;background:#0f172a;color:#fff;font-family:sans-serif">
          <div id="title" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;background:#1e293b">
            <h1>Space Runner</h1>
            <button id="start" style="padding:14px 28px;font-size:20px;background:#22c55e;color:#052e16;border:0;border-radius:8px">Play Now</button>
          </div>
          <canvas id="game" width="1280" height="720" style="display:block;width:100vw;height:100vh"></canvas>
          <script>
            let phase = 'title';
            let x = 120;
            const ctx = document.getElementById('game').getContext('2d');
            function draw() {
              ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 1280, 720);
              ctx.fillStyle = '#38bdf8'; ctx.fillRect(x, 260, 180, 140);
              ctx.fillStyle = '#f59e0b'; ctx.fillRect(880, 140, 220, 180);
            }
            draw();
            document.getElementById('start').addEventListener('click', () => {
              phase = 'playing';
              document.getElementById('title').remove();
              draw();
            });
            addEventListener('keydown', e => {
              if (phase === 'playing' && (e.key === 'd' || e.key === 'D')) { x += 220; draw(); }
            });
            window.__omGame = {
              getState: () => ({ phase, x }),
              runSelfTests: () => ({ moved: { pass: x >= 120, detail: 'x=' + x } }),
            };
          </script>
        </body></html>`,
      }]);

      const defaultRun = await service.playtest(activeGame.id, { durationMs: 400 });
      const client = defaultRun.clients[0];
      assert.equal(defaultRun.visualVerification, 'verified');
      assert.deepEqual(client.screenshots?.map(s => s.label), ['initial', 'post-input']);
      assert.ok(client.contactSheetPath && existsSync(client.contactSheetPath), 'default playtest must build a contact sheet');
      assert.equal(defaultRun.contactSheetPath, client.contactSheetPath);
      const sheetBytes = await readFile(client.contactSheetPath);
      const sheetMeta = readImageMeta(sheetBytes);
      assert.ok(sheetMeta, 'contact sheet must be a valid JPEG/PNG image');
      assert.ok(sheetMeta.width <= VISUAL_CONTACT_SHEET_MAX_WIDTH, `width ${sheetMeta.width} exceeded 1024px`);
      assert.ok(sheetBytes.length <= VISUAL_CONTACT_SHEET_MAX_BYTES, `size ${sheetBytes.length} exceeded 150KB`);
      assert.match(client.contactSheetLegend ?? '', /r1c1=initial/);
      assert.match(client.contactSheetLegend ?? '', /r1c2=post-input/);

      // 2. Game that reaches end-state with an HTML Game Over overlay preserves full-page HTML overlays in end-state
      //    and keeps post-input as active gameplay (not canvas-only or inverted end-state).
      const { game: endGame } = await service.create({ prompt: 'Quick end-state overlay game', multiplayer: false });
      await service.write(endGame.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0;overflow:hidden;background:#111827">
          <div id="title" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#1e1b4b;color:#fff">
            <button id="start" style="padding:14px 28px;font-size:20px">Start</button>
          </div>
          <div id="gameover" style="position:fixed;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;background:#dc2626;color:#fff;font-family:sans-serif;z-index:20">
            <h1>Game Over</h1>
            <button id="restart" style="padding:14px 28px;font-size:20px;background:#fef08a;color:#111;border:0">Restart</button>
          </div>
          <canvas id="game" width="1280" height="720" style="display:block;width:100vw;height:100vh"></canvas>
          <script>
            let phase = 'title';
            const ctx = document.getElementById('game').getContext('2d');
            function draw(bg, fg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, 1280, 720); ctx.fillStyle = fg; ctx.fillRect(280, 200, 320, 220); }
            draw('#0f172a', '#38bdf8');
            document.getElementById('start').addEventListener('click', () => {
              phase = 'playing';
              document.getElementById('title').remove();
              draw('#064e3b', '#34d399');
            });
            addEventListener('keydown', e => {
              if (phase === 'playing' && (e.key === 'd' || e.key === 'D')) {
                phase = 'gameover';
                document.getElementById('gameover').style.display = 'flex';
              }
            });
            window.__omGame = { getState: () => ({ phase, result: phase === 'gameover' ? 'loss' : null }) };
          </script>
        </body></html>`,
      }]);
      const endRun = await service.playtest(endGame.id, { durationMs: 400 });
      const endShots = endRun.clients[0].screenshots ?? [];
      assert.deepEqual(endShots.map(s => s.label), ['initial', 'post-input', 'end-state']);
      assert.ok(endRun.contactSheetPath && existsSync(endRun.contactSheetPath));
      assert.match(endRun.contactSheetLegend ?? '', /r2c1=end-state/);

      // Verify end-state captured the full-page red HTML Game Over overlay (#dc2626),
      // while post-input captured the green active gameplay canvas (#064e3b).
      const sampleCornerRgb = async (shotPath: string) => {
        const decoded = decodePngPixels(await readFile(shotPath));
        assert.ok(decoded, `Failed to decode PNG ${shotPath}`);
        const idx = (16 * decoded.width + 16) * 4;
        return [decoded.rgba[idx], decoded.rgba[idx + 1], decoded.rgba[idx + 2]] as const;
      };
      const [postR, postG, postB] = await sampleCornerRgb(endShots[1].path);
      assert.ok(postG > postR && postG > postB, `Expected post-input corner to be green gameplay, got rgb(${postR},${postG},${postB})`);
      const [endR, endG, endB] = await sampleCornerRgb(endShots[2].path);
      assert.ok(endR > 180 && endG < 80 && endB < 80, `Expected end-state corner to capture red HTML Game Over overlay, got rgb(${endR},${endG},${endB})`);
    } catch (error) {
      if (/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))) {
        t.skip('Sandbox blocks local Chrome or loopback: ' + String(error).slice(0, 300));
        return;
      }
      throw error;
    }
  });
});

test('All 4 tool return channels emit prefix-immutable bounded visual payloads (Codex hint vs <=150KB image block)', async () => {
  await withTempWorkspace(async ({ dir, store, phase1 }) => {
    const diagDir = path.join(dir, '.diagnostics', 'playtests', 'demo-game');
    await mkdir(diagDir, { recursive: true });
    const boundedJpegPath = path.join(diagDir, 'test-1-sheet-11112222.jpg');
    const boundedJpeg = makeSyntheticJpeg(960, 540, 12 * 1024);
    await writeFile(boundedJpegPath, boundedJpeg);

    const oversizedJpegPath = path.join(diagDir, 'test-1-sheet-oversized.jpg');
    await writeFile(oversizedJpegPath, makeSyntheticJpeg(960, 540, 220 * 1024));

    const designDiagDir = path.join(dir, 'design', 'diagnostics', 'demo-design', 'run-1');
    await mkdir(designDiagDir, { recursive: true });
    const designSheetPngPath = path.join(designDiagDir, 'contact-sheet.png');
    const designSheetJpgPath = path.join(designDiagDir, 'contact-sheet.jpg');
    await writeFile(designSheetPngPath, makePatternPng(960, 600, 9));
    await writeFile(designSheetJpgPath, boundedJpeg);

    const sampleGameVerify = {
      room: 'test-room',
      visualVerification: 'verified',
      contactSheetPath: boundedJpegPath,
      contactSheetLegend: 'Grid 2x1 (row-major): [1] r1c1=initial, [2] r1c2=post-input',
      clients: [{
        consoleErrors: [],
        failedRequests: [],
        screenshotPath: boundedJpegPath,
        screenshots: [
          { label: 'initial', path: boundedJpegPath },
          { label: 'post-input', path: boundedJpegPath },
        ],
        contactSheetPath: boundedJpegPath,
        contactSheetLegend: 'Grid 2x1 (row-major): [1] r1c1=initial, [2] r1c2=post-input',
        assertions: [],
      }],
    };
    const sampleDesignVerify = {
      ok: true,
      passed: true,
      studio: 'design',
      verifier: 'verify',
      projectId: 'demo-design',
      revision: 'rev-abc',
      contactSheetPath: designSheetPngPath,
      contactSheetPreviewPath: designSheetJpgPath,
      contactSheetLegend: 'Grid 1x1 (row-major): [1] r1c1=desktop',
      screenshots: [{ label: 'desktop', path: designSheetPngPath }],
      issues: [],
    };
    const expectedChecklistIds = OBJECTIVE_VISUAL_DEFECT_CHECKLIST.map(item => item.id);
    assert.deepEqual(expectedChecklistIds, [
      'blank_canvas',
      'overlap_or_clipping',
      'text_or_hud_overflow',
      'broken_assets',
      'missing_primary_controls',
    ]);

    // Over-budget JPEG (>150KB) must NEVER attach a raw >150KB inline image.
    const overBudgetResult = await buildVisualVerifyToolResult(
      { ...sampleGameVerify, contactSheetPath: oversizedJpegPath, clients: [{ ...sampleGameVerify.clients[0], contactSheetPath: oversizedJpegPath }] },
      { mode: 'inline_image', allowedRoots: [dir] },
    );
    assert.equal(overBudgetResult.mcpContent.filter(b => b.type === 'image').length, 0);
    assert.equal(overBudgetResult.visualReview.imageAttached, false);
    assert.equal(overBudgetResult.visualReview.imageOmittedReason, 'exceeds_size_budget');

    // Single-screenshot scripts and keyframes_only runs (no contactSheetPath) still attach 1 bounded fallback image in inline_image mode.
    const singleShotPngPath = path.join(diagDir, 'single-script-shot.png');
    await writeFile(singleShotPngPath, makePatternPng(1280, 720, 11));
    const singleShotResult = await buildVisualVerifyToolResult(
      {
        room: 'single-shot-room',
        visualVerification: 'verified',
        contactSheetFallback: 'keyframes_only',
        clients: [{
          consoleErrors: [],
          failedRequests: [],
          screenshotPath: singleShotPngPath,
          screenshots: [{ label: 'only_shot', path: singleShotPngPath }],
          assertions: [],
        }],
      },
      { mode: 'inline_image', allowedRoots: [dir] },
    );
    assert.equal(singleShotResult.visualReview.status, 'keyframes_only');
    assert.equal(singleShotResult.visualReview.imageAttached, true);
    const singleShotImgs = singleShotResult.mcpContent.filter(b => b.type === 'image');
    assert.equal(singleShotImgs.length, 1, 'inline_image mode must attach 1 bounded fallback keyframe when contactSheetPath is absent');
    assert.equal(singleShotResult.codexContentItems.filter(b => b.type === 'inputImage').length, 1);
    const singleShotDecoded = Buffer.from(singleShotImgs[0].data, 'base64');
    assert.ok(singleShotDecoded.length <= VISUAL_CONTACT_SHEET_MAX_BYTES);
    const singleShotMeta = readImageMeta(singleShotDecoded);
    assert.ok(singleShotMeta && singleShotMeta.width <= VISUAL_CONTACT_SHEET_MAX_WIDTH);
    assert.equal(JSON.stringify(singleShotResult.structuredContent).includes(singleShotImgs[0].data), false);

    // Tool name normalization handles mcp__openmotion__, mcp__opengame__, and mcp__opendesign__ prefixes.
    assert.equal(isVisualVerifyTool('mcp__openmotion__opendesign_verify', { studio: 'game', verifier: 'playtest' }), true);
    assert.equal(isVisualVerifyTool('mcp__opengame__opendesign_verify', { studio: 'game', verifier: 'playtest' }), true);
    assert.equal(isVisualVerifyTool('mcp__opendesign__opendesign_verify', { studio: 'design', verifier: 'verify' }), true);

    // Channel 1: Local direct Codex (SuperAgentConversations) -> compact hint + checklist, ZERO base64, prefix immutable.
    const superAgent = new SuperAgentConversations(store, () => phase1, {
      origin: () => 'http://127.0.0.1:4321',
    });
    try {
      const chat = await superAgent.create({ title: 'Visual Verify Codex Test', engine: 'codex' });
      const active = (superAgent as any).active.get(chat.id) ?? {
        chat: await superAgent.get(chat.id),
        timing: new TurnTiming(),
        stopped: false,
        deleted: false,
        writes: Promise.resolve(),
        listeners: new Set(),
        inFlightTools: new Set(),
        attachedDesignComments: [],
      };
      // Seed prior turn history to verify Prompt Cache prefix immutability.
      const priorMsg = { id: 'msg-turn-1', role: 'assistant' as const, text: 'Prior turn answer', createdAt: 1000 };
      active.chat.messages.push(priorMsg);
      const priorSnapshot = JSON.stringify(active.chat.messages[0]);

      const origExec = (superAgent as any).executeToolCall.bind(superAgent);
      (superAgent as any).executeToolCall = async (_a: unknown, name: string, args: Record<string, unknown>) => {
        if (name === 'opendesign_verify' && args.studio === 'game') return sampleGameVerify;
        if (name === 'opendesign_verify' && args.studio === 'design') return sampleDesignVerify;
        return origExec(_a, name, args);
      };

      const runtimeCtx = { origin: 'http://127.0.0.1:4321', phase1: () => phase1 };
      const codexOutcome = await (superAgent as any).executeAndRecordToolCall(
        active,
        'opendesign_verify',
        { studio: 'game', projectId: 'demo-game', verifier: 'playtest' },
        'call-codex-verify',
        runtimeCtx,
      );
      assert.equal(codexOutcome.success, true);
      assert.equal(
        codexOutcome.contentItems.some((item: any) => item.type === 'inputImage' || String(item.imageUrl ?? '').includes('base64,')),
        false,
        'Local direct Codex must NOT inline base64 image data',
      );
      const codexPayload = JSON.parse(codexOutcome.contentItems[0].text);
      assert.equal(codexPayload.contactSheetPath, boundedJpegPath);
      assert.match(String(codexPayload.viewImageHint ?? ''), /view_image/);
      assert.deepEqual(codexPayload.visualReview.checklist.map((c: any) => c.id), expectedChecklistIds);
      assert.equal(codexPayload.visualReview.maxFixPasses, VISUAL_FIX_PASS_LIMIT);
      assert.match(String(codexPayload.visualReview.policy), /1-2 targeted visual fix passes/i);
      // Prior turn history MUST remain completely unchanged (Prompt Cache prefix immutable).
      assert.equal(JSON.stringify(active.chat.messages[0]), priorSnapshot);

      // Channel 2a: Super Agent Claude MCP server -> attaches <= 1 bounded compressed JPEG block + checklist.
      const claudeMcp = await (superAgent as any).startClaudeMcpServer(active, runtimeCtx);
      try {
        for (const [label, verifyArgs] of [
          ['game', { studio: 'game', projectId: 'demo-game', verifier: 'playtest' }],
          ['design', { studio: 'design', projectId: 'demo-design', verifier: 'verify' }],
        ] as const) {
          const resp = await fetch(claudeMcp.url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${claudeMcp.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: `claude-${label}`,
              method: 'tools/call',
              params: { name: 'opendesign_verify', arguments: verifyArgs },
            }),
          });
          assert.equal(resp.status, 200);
          const body: any = await resp.json();
          assert.equal(body.result.isError, false);
          const imgBlocks = body.result.content.filter((b: any) => b.type === 'image');
          assert.equal(imgBlocks.length, 1, `Claude MCP (${label}) must attach exactly 1 bounded image block`);
          assert.equal(imgBlocks[0].mimeType, 'image/jpeg');
          const decoded = Buffer.from(imgBlocks[0].data, 'base64');
          assert.ok(decoded.length <= VISUAL_CONTACT_SHEET_MAX_BYTES);
          const meta = readImageMeta(decoded);
          assert.ok(meta && meta.width <= VISUAL_CONTACT_SHEET_MAX_WIDTH);
          const textJson = JSON.parse(body.result.content.find((b: any) => b.type === 'text').text);
          assert.deepEqual(textJson.visualReview.checklist.map((c: any) => c.id), expectedChecklistIds);
          assert.equal(textJson.visualReview.imageAttached, true);
          assert.equal(JSON.stringify(body.result.structuredContent).includes(imgBlocks[0].data), false);
        }
      } finally {
        await claudeMcp.close();
      }

      // Channel 2b: Remote Bridge (agent-bridge.ts toMcpContentBlocks + agent-bridge-script.ts runMcpRelay)
      const bridgeActive = { ...active, runtimeId: 'bridge:remote-mac' };
      try {
        const bridgeOutcome = await (superAgent as any).executeAndRecordToolCall(
          bridgeActive,
          'opendesign_verify',
          { studio: 'game', projectId: 'demo-game', verifier: 'playtest' },
          'call-bridge-verify',
          runtimeCtx,
        );
        assert.equal(bridgeOutcome.contentItems.filter((i: any) => i.type === 'inputImage').length, 1);
        const bridgeMcpBlocks = toMcpContentBlocks(
          {
            contentItems: [
              ...bridgeOutcome.contentItems,
              // Duplicate image injected to prove maxImages: 1 enforcement in bridge MCP relay
              bridgeOutcome.contentItems.find((i: any) => i.type === 'inputImage'),
            ],
            structuredContent: bridgeOutcome.storedValue,
          },
          { maxImages: 1 },
        );
        assert.equal(bridgeMcpBlocks.filter(b => b.type === 'image').length, 1);

        // Verify rendered standalone bridge script (--mcp-relay) forwards bounded image block end-to-end.
        const bridgeScriptPath = path.join(dir, 'openmotion-agent-bridge.mjs');
        await writeFile(bridgeScriptPath, renderStandaloneBridgeScript('http://127.0.0.1:1'), 'utf8');
        const mockBridgeServer = createServer((req, res) => {
          const chunks: Buffer[] = [];
          req.on('data', c => chunks.push(Buffer.from(c)));
          req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              ok: true,
              contentItems: [
                ...bridgeOutcome.contentItems,
                bridgeOutcome.contentItems.find((i: any) => i.type === 'inputImage'),
              ],
              structuredContent: bridgeOutcome.storedValue,
            }));
          });
        });
        await new Promise<void>(resolve => mockBridgeServer.listen(0, '127.0.0.1', resolve));
        const bridgePort = (mockBridgeServer.address() as { port: number }).port;
        try {
          const relayOut = await new Promise<string>((resolve, reject) => {
            const child = spawn(process.execPath, [bridgeScriptPath, '--mcp-relay'], {
              env: {
                ...process.env,
                APP_BRIDGE_SERVER: `http://127.0.0.1:${bridgePort}`,
                APP_BRIDGE_TOKEN: 'test-token',
                APP_BRIDGE_RUN_ID: 'run-1',
                APP_BRIDGE_TOOLS_B64: Buffer.from('[]').toString('base64'),
              },
              stdio: ['pipe', 'pipe', 'pipe'],
            });
            let out = '';
            let err = '';
            child.stdout.on('data', d => { out += d; });
            child.stderr.on('data', d => { err += d; });
            child.once('error', reject);
            child.once('close', code => code === 0 ? resolve(out) : reject(new Error(`Bridge relay exited ${code}: ${err}`)));
            child.stdin.end(JSON.stringify({
              jsonrpc: '2.0',
              id: 77,
              method: 'tools/call',
              params: { name: 'opendesign_verify', arguments: { studio: 'game', projectId: 'demo-game', verifier: 'playtest' } },
            }) + '\n');
          });
          const relayReply = JSON.parse(relayOut.trim());
          const relayImgs = relayReply.result.content.filter((b: any) => b.type === 'image');
          assert.equal(relayImgs.length, 1, 'Standalone bridge script MCP relay must emit exactly 1 bounded image block');
          assert.equal(relayImgs[0].mimeType, 'image/jpeg');
          assert.ok(Buffer.from(relayImgs[0].data, 'base64').length <= VISUAL_CONTACT_SHEET_MAX_BYTES);
        } finally {
          mockBridgeServer.closeAllConnections();
          await new Promise<void>(resolve => mockBridgeServer.close(() => resolve()));
        }
      } finally {
        await bridgeActive.writes;
        await active.writes;
      }
    } finally {
      await superAgent.close();
    }

    // Channel 3: Stdio MCP (`mcp.ts` rpc) -> Game playtest & Design verify both attach <=1 bounded image + checklist.
    const mockPhase1Caller = async ({ name, arguments: args }: { name: string; arguments: any }) => {
      if (name === 'opendesign_verify' && args.studio === 'game') return sampleGameVerify;
      if (name === 'opendesign_verify' && args.studio === 'design') return sampleDesignVerify;
      throw new Error(`Unexpected call: ${name}`);
    };
    for (const [label, args] of [
      ['game', { studio: 'game', projectId: 'demo-game', verifier: 'playtest' }],
      ['design', { studio: 'design', projectId: 'demo-design', verifier: 'verify' }],
    ] as const) {
      const reply: any = await rpc(
        { jsonrpc: '2.0', id: `stdio-${label}`, method: 'tools/call', params: { name: 'opendesign_verify', arguments: args } },
        store,
        undefined,
        undefined,
        undefined,
        { kernelMode: 'v2', transport: 'stdio', callPhase1: mockPhase1Caller },
      );
      assert.equal(Boolean(reply.result.isError), false);
      const imgs = reply.result.content.filter((b: any) => b.type === 'image');
      assert.equal(imgs.length, 1, `Stdio MCP (${label}) must attach 1 bounded image block`);
      assert.equal(imgs[0].mimeType, 'image/jpeg');
      assert.ok(Buffer.from(imgs[0].data, 'base64').length <= VISUAL_CONTACT_SHEET_MAX_BYTES);
      assert.deepEqual(reply.result.structuredContent.visualReview.checklist.map((c: any) => c.id), expectedChecklistIds);
      assert.equal(JSON.stringify(reply.result.structuredContent).includes(imgs[0].data), false);
    }

    // Channel 4: HTTP MCP (`gateway/mcp-http.ts`) -> Standard & Modern HTTP both attach <=1 bounded image + checklist.
    const gateway = mcpHttpFor(store);
    const httpServer = createServer((req, res) => {
      void gateway.handle(req, res, {
        invokePhase1: mockPhase1Caller,
        editorToken: 'test-editor-token',
        previewOrigin: 'http://127.0.0.1:4321',
        env: { ...process.env, OPENDESIGN_MCP_KERNEL: 'v2' },
      });
    });
    await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', resolve));
    const httpPort = (httpServer.address() as { port: number }).port;
    const mcpUrl = `http://127.0.0.1:${httpPort}${MCP_HTTP_PATH}`;
    try {
      // Standard HTTP JSON-RPC POST
      const stdResp = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-editor-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'opendesign_verify', arguments: { studio: 'game', projectId: 'demo-game', verifier: 'playtest' } },
        }),
      });
      assert.equal(stdResp.status, 200);
      const stdBody: any = await stdResp.json();
      const stdImgs = stdBody.result.content.filter((b: any) => b.type === 'image');
      assert.equal(stdImgs.length, 1);
      assert.equal(stdImgs[0].mimeType, 'image/jpeg');
      assert.ok(Buffer.from(stdImgs[0].data, 'base64').length <= VISUAL_CONTACT_SHEET_MAX_BYTES);
      assert.deepEqual(stdBody.result.structuredContent.visualReview.checklist.map((c: any) => c.id), expectedChecklistIds);

      // Modern MCP HTTP POST (protocol 2026-07-28) for Design verify
      const version = '2026-07-28';
      const modResp = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-editor-token',
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Mcp-Protocol-Version': version,
          'Mcp-Method': 'tools/call',
          'Mcp-Name': 'opendesign_verify',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'opendesign_verify',
            arguments: { studio: 'design', projectId: 'demo-design', verifier: 'verify' },
            _meta: {
              [PROTOCOL_VERSION_META_KEY]: version,
              [CLIENT_INFO_META_KEY]: { name: 'Visual Verify HTTP Test', version: '1.0.0' },
              [CLIENT_CAPABILITIES_META_KEY]: {},
            },
          },
        }),
      });
      assert.equal(modResp.status, 200);
      const modBody: any = await modResp.json();
      const modImgs = modBody.result.content.filter((b: any) => b.type === 'image');
      assert.equal(modImgs.length, 1);
      assert.equal(modImgs[0].mimeType, 'image/jpeg');
      assert.ok(Buffer.from(modImgs[0].data, 'base64').length <= VISUAL_CONTACT_SHEET_MAX_BYTES);
      assert.deepEqual(modBody.result.structuredContent.visualReview.checklist.map((c: any) => c.id), expectedChecklistIds);
    } finally {
      httpServer.closeAllConnections();
      await new Promise<void>(resolve => httpServer.close(() => resolve()));
      await gateway.close();
    }
  });
});

test('Gate integration preserves PR #555 selfTestVerification, pristineTemplateCopy, lightweight non-visual edits, and Chromium degraded honesty', async t => {
  await withTempWorkspace(async ({ dir, store, phase1 }) => {
    const games = gameProjectsFor(dir);
    assert.equal(isLightweightNonVisualGamePath('tuning.json'), true);
    assert.equal(isLightweightNonVisualGamePath('public/tuning.json'), true);
    assert.equal(isLightweightNonVisualGamePath('audio.json'), true);
    assert.equal(isLightweightNonVisualGamePath('assets/audio/sfx-manifest.json'), true);
    assert.equal(isLightweightNonVisualGamePath('locales/en.json'), true);
    assert.equal(isLightweightNonVisualGamePath('README.md'), true);
    assert.equal(isLightweightNonVisualGamePath('index.html'), false);
    assert.equal(isLightweightNonVisualGamePath('logic.js'), false);
    assert.equal(isLightweightNonVisualGamePath('main.js'), false);

    // 1. Author game under PR #555 selfTestVerification gate and pass playtest
    const { game } = await games.create({ prompt: 'Self-test and visual gate test', multiplayer: false });
    await games.write(game.id, [{ path: 'index.html', content: '<canvas id="game"></canvas>' }], { requireSelfTests: true });
    await assert.rejects(games.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });

    const runBrowserMock = t.mock.method(games as any, 'runBrowser', async () => ({
      visualVerification: 'verified',
      clients: [{ assertions: [{ name: 'selfTest:score', passed: true }] }],
    }));
    await games.playtest(game.id, { requireSelfTests: true });
    assert.equal((await games.status(game.id, 'ready')).status, 'ready');
    assert.equal((await games.getVisualVerification(game.id))?.status, 'verified');

    // Lightweight non-visual edits MUST NOT break ready status or invalidate selfTestVerification
    await games.write(game.id, [
      { path: 'tuning.json', content: JSON.stringify({ schemaVersion: 1, values: [] }) },
      { path: 'audio.json', content: JSON.stringify({ bgmVolume: 0.7 }) },
      { path: 'locales/en.json', content: JSON.stringify({ start: 'Play' }) },
      { path: 'README.md', content: '# Notes\n' },
    ]);
    assert.equal((await games.get(game.id)).status, 'ready');
    assert.equal((await games.status(game.id, 'ready')).status, 'ready');
    assert.equal((await games.getVisualVerification(game.id))?.status, 'verified');

    // Playable source edits STILL invalidate selfTestVerification and demote ready -> building
    await games.write(game.id, [{ path: 'index.html', content: '<canvas id="game" width="900"></canvas>' }]);
    assert.equal((await games.get(game.id)).status, 'building');
    await assert.rejects(games.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });
    assert.equal(await games.getVisualVerification(game.id), null);

    // 2. Chromium degraded failure MUST record visualVerification="degraded", never falsely pass selfTestVerification, and propagate honestly
    runBrowserMock.mock.mockImplementationOnce(async () => {
      throw new GameError(
        'Headless game browser failed to launch: No usable sandbox!',
        500,
        'GAME_BROWSER_LAUNCH_FAILED',
        false,
      );
    });
    await assert.rejects(
      games.playtest(game.id, { requireSelfTests: true }),
      (err: unknown) => {
        assert.ok(err instanceof GameError);
        assert.equal(err.code, 'GAME_BROWSER_LAUNCH_FAILED');
        assert.equal(err.visualVerification, 'degraded');
        assert.match(err.visualVerificationReason ?? '', /No usable sandbox/);
        assert.match(err.message, /NEVER claim visual verification passed/);
        assert.equal(err.visualReview?.status, 'degraded');
        return true;
      },
    );
    // PR #555 gate MUST still block ready (zero false pass on degraded Chromium!).
    await assert.rejects(games.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });
    const persistedDegraded = await games.getVisualVerification(game.id);
    assert.equal(persistedDegraded?.status, 'degraded');
    assert.match(persistedDegraded?.reason ?? '', /No usable sandbox/);

    // opendesign_present(studio="game") surfaces degraded state honestly.
    const presentedGame: any = await phase1.callKernel('opendesign_present', {
      target: 'artifact',
      studio: 'game',
      projectId: game.id,
    });
    assert.equal(presentedGame.visualVerification, 'degraded');
    assert.match(String(presentedGame.visualVerificationHint ?? ''), /NEVER claim visual verification passed/);

    // MCP error path also preserves visualVerification="degraded" in structuredContent.
    runBrowserMock.mock.mockImplementationOnce(async () => {
      throw Object.assign(
        new Error('GAME_BROWSER_UNAVAILABLE: Local Chrome, Chromium, or Microsoft Edge was not found.'),
        { code: 'GAME_BROWSER_UNAVAILABLE', applied: false },
      );
    });
    const mcpDegradedReply: any = await rpc(
      {
        jsonrpc: '2.0',
        id: 'degraded-game',
        method: 'tools/call',
        params: { name: 'opendesign_verify', arguments: { studio: 'game', projectId: game.id, verifier: 'playtest' } },
      },
      store,
      undefined,
      undefined,
      undefined,
      {
        kernelMode: 'v2',
        transport: 'stdio',
        callPhase1: async ({ name, arguments: args, trackingHost }) => phase1.callKernel(name, args, trackingHost),
      },
    );
    assert.equal(mcpDegradedReply.result.isError, true);
    assert.equal(mcpDegradedReply.result.structuredContent.visualVerification, 'degraded');
    assert.equal(mcpDegradedReply.result.structuredContent.error.visualVerification, 'degraded');
    assert.match(mcpDegradedReply.result.content[0].text, /NEVER claim visual verification passed/);
  });
});

test('Design Studio opendesign_present emits non-blocking soft unverified/degraded/verified hints without adding a ready status machine', async t => {
  await withTempWorkspace(async ({ dir, store, phase1 }) => {
    const design = designProjectsFor(dir);
    const created = await design.create({
      requestId: 'design-hint-create',
      scenario: 'prototype',
      title: 'Visual Verification Hint Demo',
    });
    assert.equal('status' in created, false, 'Design Studio must NOT introduce a game-like ready status machine');

    // 1. Fresh revision -> opendesign_present succeeds non-blocking with soft unverified hint
    const presentUnverified: any = await phase1.callKernel('opendesign_present', {
      target: 'artifact',
      studio: 'design',
      projectId: created.id,
    });
    assert.ok(presentUnverified.previewUrl);
    assert.equal(presentUnverified.visualVerification.status, 'unverified');
    assert.equal(presentUnverified.visualVerification.verifiedForCurrentRevision, false);
    assert.equal(presentUnverified.visualVerification.currentRevision, created.revision);
    assert.match(presentUnverified.visualVerification.hint, /opendesign_verify/);

    // Super Agent opendesign_present(studio="design") emits the exact same non-blocking hint.
    const superAgent = new SuperAgentConversations(store, () => phase1, {
      origin: () => 'http://127.0.0.1:4321',
    });
    try {
      const chat = await superAgent.create({ title: 'Design Present Hint', engine: 'codex' });
      const active = {
        chat: await superAgent.get(chat.id),
        stopped: false,
        deleted: false,
        writes: Promise.resolve(),
        listeners: new Set(),
        inFlightTools: new Set(),
        attachedDesignComments: [],
      };
      const saPresent: any = await (superAgent as any).executeToolCall(
        active,
        'opendesign_present',
        { target: 'artifact', studio: 'design', projectId: created.id },
        'call-sa-design-present',
        { origin: 'http://127.0.0.1:4321', phase1: () => phase1 },
      );
      assert.equal(saPresent.presented, true);
      assert.equal(saPresent.visualVerification.status, 'unverified');
      assert.equal(saPresent.visualVerification.verifiedForCurrentRevision, false);
    } finally {
      await superAgent.close();
    }

    // 2. Chromium degraded failure on Design verify (real launchDesignHeadlessBrowser DesignError) records degraded status honestly
    const realLaunchError = new DesignError(
      'UNSUPPORTED',
      'Headless browser failed to launch for visual export: spawn EPERM',
      503,
    );
    assert.equal(isChromiumDegradedError(realLaunchError), true);
    const launchMock = t.mock.method(design as any, 'launchHeadless', async () => {
      throw realLaunchError;
    });
    await assert.rejects(
      design.verify(created.id),
      (err: unknown) => {
        assert.ok(err instanceof DesignError);
        assert.equal(err.code, 'UNSUPPORTED');
        assert.equal(err.status, 503);
        assert.equal(err.visualVerification, 'degraded');
        assert.match(err.visualVerificationReason ?? '', /Headless browser failed to launch for visual export/);
        assert.equal(err.message.includes('UNSUPPORTED: UNSUPPORTED:'), false);
        assert.match(err.message, /NEVER claim visual verification passed/);
        return true;
      },
    );
    launchMock.mock.restore();

    const presentDegraded: any = await phase1.callKernel('opendesign_present', {
      target: 'artifact',
      studio: 'design',
      projectId: created.id,
    });
    assert.ok(presentDegraded.previewUrl, 'Design present stays non-blocking even when Chromium is degraded');
    assert.equal(presentDegraded.visualVerification.status, 'degraded');
    assert.equal(presentDegraded.visualVerification.ok, false);
    assert.equal(presentDegraded.visualVerification.verifiedForCurrentRevision, false);
    assert.match(presentDegraded.visualVerification.hint, /NEVER claim visual verification passed/);

    // 3. Failed Design verify (ok=false) MUST report verifiedForCurrentRevision=false with non-blocking fix hint
    const failedSheetPath = path.join(dir, 'failed-contact-sheet.png');
    await (design as any).recordVisualVerification(created.id, {
      revision: created.revision,
      verifiedAt: Date.now(),
      status: 'verified',
      ok: false,
      contactSheetPath: failedSheetPath,
    });
    const presentFailed: any = await phase1.callKernel('opendesign_present', {
      target: 'artifact',
      studio: 'design',
      projectId: created.id,
    });
    assert.ok(presentFailed.previewUrl, 'Design present stays non-blocking even when latest verify failed');
    assert.equal(presentFailed.visualVerification.status, 'failed');
    assert.equal(presentFailed.visualVerification.ok, false);
    assert.equal(presentFailed.visualVerification.verifiedForCurrentRevision, false);
    assert.equal(presentFailed.visualVerification.contactSheetPath, failedSheetPath);
    assert.match(presentFailed.visualVerification.hint, /opendesign_verify/);

    // 4. After recording passing verification (ok=true) for the current revision, present reports verified; editing files resets to unverified
    await (design as any).recordVisualVerification(created.id, {
      revision: created.revision,
      verifiedAt: Date.now(),
      status: 'verified',
      ok: true,
    });
    const presentVerified: any = await phase1.callKernel('opendesign_present', {
      target: 'artifact',
      studio: 'design',
      projectId: created.id,
    });
    assert.equal(presentVerified.visualVerification.status, 'verified');
    assert.equal(presentVerified.visualVerification.ok, true);
    assert.equal(presentVerified.visualVerification.verifiedForCurrentRevision, true);

    const edited = await design.write(created.id, {
      requestId: 'design-hint-edit',
      expectedRevision: created.revision,
      files: [{ path: 'index.html', content: '<!doctype html><html><body><h1>Revised</h1></body></html>' }],
    });
    const presentAfterEdit: any = await phase1.callKernel('opendesign_present', {
      target: 'artifact',
      studio: 'design',
      projectId: created.id,
    });
    assert.equal(presentAfterEdit.visualVerification.status, 'unverified');
    assert.equal(presentAfterEdit.visualVerification.verifiedForCurrentRevision, false);
    assert.equal(presentAfterEdit.visualVerification.currentRevision, edited.project.revision);
    assert.equal(presentAfterEdit.visualVerification.lastVerifiedRevision, created.revision);
  });
});

test('shared/visual-verification.ts is registered in distributionFiles for all runtime profiles', async () => {
  for (const profile of ['phase1', 'legacy']) {
    const selected = await distributionFiles(profile, file => file === 'shared/visual-verification.ts');
    assert.deepEqual(selected, ['shared/visual-verification.ts'], `Missing shared/visual-verification.ts in ${profile}`);
  }
});

test('composeNodePngContactSheet returns null instead of emitting an over-budget sheet', async () => {
  await withTempWorkspace(async ({ dir }) => {
    const width = 480;
    const height = 270;
    const rgba = new Uint8Array(width * height * 4);
    // Deterministic high-entropy noise so even 0.3x PNG exceeds a 512-byte budget.
    let state = 0x12345678;
    for (let i = 0; i < rgba.length; i += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      rgba[i] = state & 0xff;
      rgba[i + 1] = (state >>> 8) & 0xff;
      rgba[i + 2] = (state >>> 16) & 0xff;
      rgba[i + 3] = 255;
    }
    const shotPath = path.join(dir, 'noisy.png');
    await writeFile(shotPath, encodeRgbaPng(width, height, rgba, true));
    const outputPath = path.join(dir, 'over-budget-sheet.png');
    const sheet = await composeNodePngContactSheet(
      [{ label: 'initial', path: shotPath }],
      outputPath,
      { maxBytes: 512, maxWidth: 1024 },
    );
    assert.equal(sheet, null);
    assert.equal(existsSync(outputPath), false);
  });
});

test('isVisualVerifyTool does not treat static Design check with entry as visual verification', () => {
  assert.equal(
    isVisualVerifyTool('opendesign_verify', { studio: 'design', verifier: 'check', entry: 'index.html' }),
    false,
  );
  assert.equal(
    isVisualVerifyTool('opendesign_verify', { studio: 'design', verifier: 'check', params: { entry: 'index.html' } }),
    false,
  );
  assert.equal(
    isVisualVerifyTool('opendesign_verify', { studio: 'design', verifier: 'verify', entry: 'index.html' }),
    true,
  );
  assert.equal(
    isVisualVerifyTool('opendesign_verify', { studio: 'design', verifier: 'check', viewports: ['desktop'] }),
    true,
  );
  assert.equal(
    isVisualVerifyTool('opendesign_verify', { studio: 'design', verifier: 'check', params: { checkExportedPptx: true } }),
    true,
  );
});

test('Game playtest binds visualVerification to the inspected revision and invalidates on visual metadata edits', async t => {
  await withTempWorkspace(async ({ dir }) => {
    const games = gameProjectsFor(dir);
    const created = await games.create({ prompt: 'Revision Bound Verification Game', multiplayer: false });
    const game = created.game;
    await games.write(game.id, [{ path: 'index.html', content: '<canvas id="game" width="800" height="600"></canvas>' }]);

    // 1. Concurrent playable source edit while default playtest is running MUST NOT mark the newer revision verified.
    let releaseBrowser!: () => void;
    let browserStarted!: () => void;
    const startedPromise = new Promise<void>(resolve => { browserStarted = resolve; });
    const releasePromise = new Promise<void>(resolve => { releaseBrowser = resolve; });
    const runBrowserMock = t.mock.method(games as any, 'runBrowser', async () => {
      browserStarted();
      await releasePromise;
      return {
        room: 'test-room',
        viewport: { width: 1280, height: 720 },
        durationMs: 120,
        visualVerification: 'verified',
        contactSheetPath: path.join(dir, 'stale-sheet.png'),
        clients: [{ id: 1, consoleErrors: [], pageErrors: [], failedRequests: [], screenshots: [], probes: [] }],
      };
    });
    const pendingPlaytest = games.playtest(game.id);
    await startedPromise;
    await games.write(game.id, [{ path: 'index.html', content: '<canvas id="game" width="900" height="600"></canvas>' }]);
    releaseBrowser();
    await pendingPlaytest;
    assert.equal(await games.getVisualVerification(game.id), null);

    // 2. Clean default playtest persists verified status bound to current visual revision.
    runBrowserMock.mock.mockImplementationOnce(async () => ({
      room: 'test-room-2',
      viewport: { width: 1280, height: 720 },
      durationMs: 120,
      visualVerification: 'verified',
      contactSheetPath: path.join(dir, 'fresh-sheet.png'),
      clients: [{ id: 1, consoleErrors: [], pageErrors: [], failedRequests: [], screenshots: [], probes: [] }],
    }));
    await games.playtest(game.id);
    const verified = await games.getVisualVerification(game.id);
    assert.equal(verified?.status, 'verified');
    assert.ok(verified?.revision);

    // 3. Visual metadata edit (orientation change) invalidates visualVerification.
    await games.updateMeta(game.id, { orientation: 'portrait' });
    assert.equal(await games.getVisualVerification(game.id), null);

    // 4. Concurrent playable source edit while Chromium fails degraded MUST NOT mark the newer revision degraded.
    let releaseDegraded!: () => void;
    let degradedStarted!: () => void;
    const degradedStartedPromise = new Promise<void>(resolve => { degradedStarted = resolve; });
    const releaseDegradedPromise = new Promise<void>(resolve => { releaseDegraded = resolve; });
    runBrowserMock.mock.mockImplementationOnce(async () => {
      degradedStarted();
      await releaseDegradedPromise;
      throw new GameError('Headless game browser failed to launch: No usable sandbox!', 500, 'GAME_BROWSER_LAUNCH_FAILED', false);
    });
    const pendingDegraded = games.playtest(game.id);
    await degradedStartedPromise;
    await games.write(game.id, [{ path: 'index.html', content: '<canvas id="game" width="960" height="600"></canvas>' }]);
    releaseDegraded();
    await assert.rejects(pendingDegraded, { code: 'GAME_BROWSER_LAUNCH_FAILED' });
    assert.equal(await games.getVisualVerification(game.id), null);
  });
});
