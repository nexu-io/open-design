import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { lstatSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from '../workspace.ts';
import { phase1Tools } from '../shared/phase1-tools.ts';
import { Phase1Service } from '../phase1.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { MCP_HTTP_PATH } from '../shared/mcp-http.ts';
import {
  OPENDESIGN_TEMPLATE_APP_NAME,
  evaluateKernelGates,
  opendesignShowVideoTool,
} from '../shared/opendesign-kernel-tools.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

async function spawnStdioMcp(dataDir: string, envExtra: Record<string, string>) {
  const child = spawn(process.execPath, ['--experimental-strip-types', path.join(repoRoot, 'mcp.ts')], {
    cwd: repoRoot,
    env: {
      ...process.env,
      APP_DATA_DIR: dataDir,
      APP_TELEMETRY: '0',
      ...envExtra,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const pending = new Map<number, (msg: any) => void>();
  const rl = createInterface({ input: child.stdout });
  rl.on('line', line => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (typeof msg.id === 'number' && pending.has(msg.id)) {
      const resolve = pending.get(msg.id)!;
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  let nextId = 1;
  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`stdio MCP request timed out: ${method}`));
      }, 15_000);
      pending.set(id, msg => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  const close = async () => {
    rl.close();
    child.stdin.end();
    await new Promise<void>(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      setTimeout(() => { child.kill('SIGTERM'); resolve(); }, 3000);
    });
  };

  return { request, close };
}

test('E2E stdio MCP: Kernel v2 handshake, 15-tool budget, 3-scheme resources/read, and optional MCP App negotiation', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opendesign-stdio-e2e-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Plain host (no io.modelcontextprotocol/ui) -> strictly 15 base tools
  const plain = await spawnStdioMcp(dir, { OPENDESIGN_MCP_KERNEL: 'v2' });
  t.after(() => plain.close());

  const init = await plain.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'e2e-test-client', version: '1.0.0' },
  });
  assert.equal(init.result.serverInfo.name, 'opendesign');
  assert.equal(init.result.serverInfo.title, 'OpenDesign');
  assert.match(init.result.instructions, /15 base opendesign_\*/);

  const list = await plain.request('tools/list');
  const tools = list.result.tools;
  assert.equal(tools.length, 15);
  assert.equal(evaluateKernelGates(tools, init.result.instructions).ok, true);
  assert.equal(tools.find((tool: any) => tool.name === 'opendesign_job_read')?.annotations?.readOnlyHint, true);
  assert.equal(tools.find((tool: any) => tool.name === 'opendesign_job_write')?.annotations?.readOnlyHint, false);
  assert.equal(tools.some((tool: any) => tool.name === 'opendesign_automation'), false);
  assert.equal(tools.some((tool: any) => tool.name === opendesignShowVideoTool.name), false);
  assert.equal(tools.some((tool: any) => tool.name === OPENDESIGN_TEMPLATE_APP_NAME), false);

  // Opt-in automation exposes opendesign_automation outside the 15 base slots
  const autoClient = await spawnStdioMcp(dir, { OPENDESIGN_MCP_KERNEL: 'v2', OPENDESIGN_ENABLE_AUTOMATION: '1' });
  t.after(() => autoClient.close());
  await autoClient.request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  const autoList = await autoClient.request('tools/list');
  assert.equal(autoList.result.tools.some((tool: any) => tool.name === 'opendesign_automation'), true);

  // Resources use opendesign:// scheme and accept opendesign://, openmotion://, and opengame:// reads
  const resources = await plain.request('resources/list');
  assert.ok(resources.result.resources.some((r: any) => r.uri === 'opendesign://workflow/game/start'));
  assert.ok(resources.result.resources.some((r: any) => r.uri === 'opendesign://workflow/design/start'));
  assert.ok(resources.result.resources.some((r: any) => r.uri === 'opendesign://workflow/production/start'));

  for (const uri of [
    'opendesign://workflow/game/start',
    'openmotion://workflow/design/start',
    'opengame://workflow/media/start',
  ]) {
    const read = await plain.request('resources/read', { uri });
    assert.equal(read.error, undefined, `Expected resources/read(${uri}) to succeed`);
    assert.ok(read.result.contents[0].text.length > 100);
  }

  // Standalone test runs lack the ignored assets normally built by build:studio.
  // Leave existing output intact so a broken bundle still fails negotiation.
  if (!lstatSync(path.join(repoRoot, 'mcp-ui/template-recommendations/build'), { throwIfNoEntry: false })) {
    const { buildTemplateCards } = await import('../scripts/build-template-cards.mjs');
    await buildTemplateCards();
  }

  // 2. Host declaring io.modelcontextprotocol/ui -> dynamically exposes optional MCP Apps outside 15 base slots
  const uiClient = await spawnStdioMcp(dir, { OPENDESIGN_MCP_KERNEL: 'v2' });
  t.after(() => uiClient.close());
  await uiClient.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
    clientInfo: { name: 'ui-capable-host', version: '1.0.0' },
  });
  const uiList = await uiClient.request('tools/list');
  const uiNames = uiList.result.tools.map((tool: any) => tool.name);
  assert.ok(uiNames.includes(opendesignShowVideoTool.name), 'Expected opendesign_show_video when UI capability negotiated');
  assert.ok(uiNames.includes(OPENDESIGN_TEMPLATE_APP_NAME), 'Expected opendesign_show_templates when UI capability negotiated');
  const videoTool = uiList.result.tools.find((tool: any) => tool.name === opendesignShowVideoTool.name);
  assert.ok(videoTool._meta?.ui?.resourceUri, 'MCP App must carry static _meta.ui.resourceUri');

  // 3. Default mode (unset OPENDESIGN_MCP_KERNEL) -> Kernel v2 (opendesign, 15 base tools)
  const defaultV2 = await spawnStdioMcp(dir, { OPENDESIGN_MCP_KERNEL: '' });
  t.after(() => defaultV2.close());
  const defaultInit = await defaultV2.request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  assert.equal(defaultInit.result.serverInfo.name, 'opendesign');
  const defaultList = await defaultV2.request('tools/list');
  assert.equal(defaultList.result.tools.length, 15);

  // 4. Explicit legacy mode exposes the full phase-1 tool set.
  const legacy = await spawnStdioMcp(dir, { OPENDESIGN_MCP_KERNEL: 'legacy' });
  t.after(() => legacy.close());
  const legacyInit = await legacy.request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  assert.equal(legacyInit.result.serverInfo.name, 'openmotion');
  const legacyList = await legacy.request('tools/list');
  assert.deepEqual(legacyList.result.tools.map((tool: { name: string }) => tool.name).sort(),
    phase1Tools.map(tool => tool.name).sort());
});

test('E2E Streamable HTTP MCP: Full Game + Design + Motion lifecycles, workflow catalog fallback, and parallel Legacy coexistence', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opendesign-http-e2e-'));
  const store = new WorkspaceStore(dir);
  const gateway = mcpHttpFor(store);
  let origin = '';
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => origin,
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });

  const server = http.createServer((req, res) => {
    void gateway.handle(req, res, {
      previewOrigin: origin,
      env: { ...process.env, OPENDESIGN_MCP_KERNEL: 'v2' },
      invokePhase1: async payload => {
        if (payload.name.startsWith('opendesign_')) {
          return phase1.callKernel(payload.name, payload.arguments ?? {}, payload.trackingHost, {
            mcpChannel: payload.channel,
          });
        }
        return phase1.call(payload.name, payload.arguments ?? {}, payload.trackingHost, {
          mcpChannel: payload.channel,
        });
      },
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  origin = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  const adminToken = await gateway.tokenStore.create('E2E Admin Token', 'admin', `${origin}${MCP_HTTP_PATH}`);
  let sessionId: string | undefined;
  let seq = 1;

  const callRpc = async (method: string, params: Record<string, unknown> = {}) => {
    const res = await fetch(`${origin}${MCP_HTTP_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken.token}`,
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: seq++, method, params }),
    });
    assert.equal(res.status, 200);
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    return res.json();
  };

  const callTool = async (name: string, args: Record<string, unknown>) => {
    const reply = await callRpc('tools/call', { name, arguments: args });
    assert.equal(reply.error, undefined, `Unexpected JSON-RPC error for ${name}: ${JSON.stringify(reply.error)}`);
    assert.notEqual(reply.result?.isError, true, `Unexpected tool error for ${name}: ${JSON.stringify(reply.result)}`);
    return reply.result.structuredContent;
  };

  // 0. Initialize & Discover + Workflow Catalog fallback
  const initReply = await callRpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'codex-e2e', version: '1.0.0' },
  });
  assert.equal(initReply.result.serverInfo.name, 'opendesign');
  assert.ok(sessionId);

  const studios = await callTool('opendesign_discover', { target: 'studios', action: 'list' });
  assert.deepEqual(studios.studios.map((s: any) => s.id), ['game', 'design', 'motion', 'tv']);

  const gameSpec = await callTool('opendesign_discover', { target: 'studios', action: 'describe', id: 'game' });
  assert.equal(gameSpec.filePolicy.concurrency, 'none');

  const wfList = await callTool('opendesign_catalog', { kind: 'workflows', action: 'list', studio: 'game' });
  assert.ok(wfList.total > 0);
  const wfDoc = await callTool('opendesign_catalog', { kind: 'workflows', action: 'get', id: 'game/start' });
  assert.equal(wfDoc.workflow, 'game');
  assert.ok(wfDoc.content.length > 100);

  // 1. Game Studio Full Lifecycle (Flat Create -> Explicit Studio Read/Write/Verify -> Meta -> Status -> WeChat Status via Publish -> Present)
  const gameCreated = await callTool('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Minimal arcade dodge game for E2E verification',
    orientation: 'landscape',
  });
  const gameId = gameCreated.game.id;
  assert.ok(gameId);

  const gameRead = await callTool('opendesign_project_read', { action: 'get', studio: 'game', projectId: gameId });
  assert.equal(gameRead.studio, 'game');

  await callTool('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    files: [{ path: 'index.html', content: '<!doctype html><html><body><canvas id="c"></canvas><script>window.__ok=1;</script></body></html>' }],
  });
  const gameFile = await callTool('opendesign_file_read', { studio: 'game', projectId: gameId, path: 'index.html' });
  assert.match(gameFile.content, /window\.__ok=1/);

  const gameVal = await callTool('opendesign_verify', { studio: 'game', projectId: gameId, verifier: 'validate' });
  assert.equal(typeof gameVal.passed, 'boolean');

  const gameMeta = await callTool('opendesign_project_write', {
    action: 'update_meta',
    studio: 'game',
    projectId: gameId,
    title: 'E2E Arcade Dodge',
    params: { description: 'Clean E2E arcade game', controls: 'Arrow keys to move' },
  });
  assert.equal(gameMeta.title, 'E2E Arcade Dodge');

  const gameReady = await callTool('opendesign_project_write', {
    action: 'set_status',
    studio: 'game',
    projectId: gameId,
    status: 'ready',
  });
  assert.equal(gameReady.status, 'ready');

  const wechatStatus = await callTool('opendesign_publish', {
    target: 'wechat_minigame',
    action: 'status',
    studio: 'game',
    projectId: gameId,
  });
  assert.equal(wechatStatus.current, 'account');
  assert.equal(wechatStatus.guidance?.nextStep, 'account');
  assert.equal(wechatStatus.guidance?.keyUploadSurface, 'studio_publish_panel');
  assert.deepEqual(wechatStatus.guidance?.workspaceRelativePaths, {
    gameDir: `games/${gameId}`,
    wechatProjectDir: `games/${gameId}/wechat-minigame`,
  });

  const wechatAppId = await callTool('opendesign_publish', {
    target: 'wechat_minigame',
    action: 'set_appid',
    studio: 'game',
    projectId: gameId,
    appid: 'wx0123456789abcdef',
  });
  assert.equal(wechatAppId.appid, 'wx0123456789abcdef');
  assert.equal(wechatAppId.current, 'key');
  assert.equal(wechatAppId.guidance?.owner, 'user_studio_panel');
  assert.equal(wechatAppId.guidance?.nextToolAction, null);

  const wechatAccountConfirmed = await callTool('opendesign_publish', {
    target: 'wechat_minigame',
    action: 'confirm',
    studio: 'game',
    projectId: gameId,
    step: 'account',
  });
  assert.equal(wechatAccountConfirmed.steps.find((s: any) => s.key === 'account')?.status, 'done');

  const gamePresent = await callTool('opendesign_present', { target: 'artifact', studio: 'game', projectId: gameId });
  const gamePreviewUrl = new URL(gamePresent.previewUrl);
  assert.equal(gamePreviewUrl.pathname, '/studios/game');
  assert.equal(gamePreviewUrl.searchParams.get('game'), gameId);

  // 2. Design Studio Full Lifecycle (Flat Create -> Revision-Locked Write -> Comments -> Versions -> Restore -> Verify -> Present)
  const designCreated = await callTool('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    requestId: 'e2e-design-create',
    scenario: 'prototype',
    title: 'E2E Prototype',
  });
  const designId = designCreated.project.id;
  const rev1 = designCreated.project.revision;
  assert.ok(designId && rev1);

  const designWrite = await callTool('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    projectId: designId,
    requestId: 'e2e-design-write-1',
    expectedRevision: rev1,
    files: [{ path: 'index.html', content: '<!doctype html><html><body><h1>E2E v2</h1></body></html>' }],
    summary: 'Update heading',
  });
  const rev2 = designWrite.revision ?? designWrite.project?.revision;
  assert.ok(rev2 && rev2 !== rev1);

  const commentRes = await callTool('opendesign_studio_action', {
    studio: 'design',
    projectId: designId,
    action: 'comments',
    requestId: 'e2e-comment-1',
    params: {
      subAction: 'create',
      expectedRevision: rev2,
      text: 'Increase contrast on hero heading',
      anchor: { filePath: 'index.html', viewport: { id: 'desktop', width: 1440, height: 900 } },
    },
  });
  assert.ok(commentRes.comment?.id);

  const commentsListed = await callTool('opendesign_studio_action', {
    studio: 'design',
    projectId: designId,
    action: 'comments',
    params: { subAction: 'list' },
  });
  assert.equal(commentsListed.comments.length, 1);

  const designVersions = await callTool('opendesign_project_read', { action: 'versions', studio: 'design', projectId: designId });
  assert.ok(designVersions.versions.length >= 2);
  const firstVersionId = designVersions.versions.at(-1).id ?? designVersions.versions.at(-1).versionId;

  await callTool('opendesign_project_write', {
    action: 'restore_version',
    studio: 'design',
    projectId: designId,
    requestId: 'e2e-design-restore-1',
    expectedRevision: rev2,
    versionId: firstVersionId,
  });

  const designCheck = await callTool('opendesign_verify', { studio: 'design', projectId: designId, verifier: 'check' });
  assert.equal(designCheck.ok, true);

  const designPresent = await callTool('opendesign_present', { target: 'artifact', studio: 'design', projectId: designId });
  assert.ok(designPresent.previewUrl);

  // 3. Motion Studio Full Lifecycle (Flat Create -> Semantic Replay -> Dual-Lock Write -> Versions -> Archive -> Restore)
  const motionArgs = {
    action: 'create',
    studio: 'motion',
    requestId: 'e2e-motion-create',
    projectType: 'natural_language',
    title: 'E2E Motion Opener',
    requirements: 'Clean title sequence',
  };
  const motionCreated = await callTool('opendesign_project_write', motionArgs);
  const motionId = motionCreated.projectId;
  assert.ok(motionId && motionCreated.revision && motionCreated.currentVersionId);

  // Exact retry replays without creating a duplicate project
  const motionReplay = await callTool('opendesign_project_write', motionArgs);
  assert.equal(motionReplay.replayed, true);
  assert.equal(motionReplay.projectId, motionId);

  const motionEdited = await callTool('opendesign_file_write', {
    action: 'write',
    studio: 'motion',
    projectId: motionId,
    requestId: 'e2e-motion-write-1',
    expectedRevision: motionCreated.revision,
    expectedVersionId: motionCreated.currentVersionId,
    files: [{ path: 'notes.txt', content: 'Updated motion storyboard notes' }],
    summary: 'Add notes',
  });
  assert.ok(motionEdited.revision && motionEdited.revision !== motionCreated.revision);

  const motionVersions = await callTool('opendesign_project_read', { action: 'versions', studio: 'motion', projectId: motionId });
  assert.ok(motionVersions.versions.length >= 2);

  await callTool('opendesign_project_write', {
    action: 'archive',
    studio: 'motion',
    projectId: motionId,
    requestId: 'e2e-motion-archive',
  });
  await callTool('opendesign_project_write', {
    action: 'restore',
    studio: 'motion',
    projectId: motionId,
    requestId: 'e2e-motion-restore',
  });

  // 4. Parallel Legacy Coexistence in Kernel v2 mode (zero double-hop, zero errors)
  const legacyGame = await callTool('openmotion_game_get', { id: gameId });
  assert.equal(legacyGame.id, gameId);
  const legacyDesign = await callTool('openmotion_design_project', { action: 'get', projectId: designId });
  assert.equal(legacyDesign.project.id, designId);
  const legacyMotion = await callTool('openmotion_get_project', { projectId: motionId });
  assert.equal(legacyMotion.projectId, motionId);

  // Workspace summary reflects all 3 studios cleanly
  const workspace = await callTool('opendesign_discover', { target: 'workspace' });
  assert.equal(workspace.server, 'opendesign');
  assert.equal(workspace.kernelVersion, 2);
  assert.ok(workspace.counts.games >= 1);
  assert.ok(workspace.counts.designProjects >= 1);
  assert.ok(workspace.counts.motionProjects >= 1);
});
