import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { startServer } from '../server.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import { identifyHost, superAgentHostContext } from '../tracking/host.ts';
import { describeExternalMcpOrigin } from '../shared/external-mcp-origin.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

test('external MCP game mutations record provenance, surface in externalTasks, deduplicate on takeover, and isolate Studio chats', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opengame-ext-mirror-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => 'http://127.0.0.1:4174',
  });
  const games = gameProjectsFor(dir, repoRoot);
  const superAgent = superAgentConversations(store);

  // 1. External MCP (Antigravity) creates and updates a game -> records mcpOrigin and surfaces in externalTasks.
  const antigravityHost = identifyHost({ name: 'antigravity', version: '2.1.0' });
  const createdExt: any = await phase1.callKernel(
    'opendesign_project_write',
    {
      action: 'create',
      studio: 'game',
      title: 'Desk Escape',
      params: { prompt: 'Portrait stealth office mini-game', orientation: 'portrait' },
    },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );
  const extGameId = createdExt.id ?? createdExt.game?.id;
  assert.ok(extGameId);

  await phase1.callKernel(
    'opendesign_project_write',
    { action: 'set_status', studio: 'game', projectId: extGameId, status: 'ready' },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );

  const extCard = await games.get(extGameId);
  assert.equal(extCard.mcpOrigin?.hostAgent, 'antigravity');
  assert.equal(extCard.mcpOrigin?.clientName, 'antigravity');
  assert.equal(extCard.mcpOrigin?.lastAction, 'status_updated');
  assert.deepEqual(describeExternalMcpOrigin(extCard.mcpOrigin), {
    brandId: 'antigravity',
    label: 'Antigravity',
    isKnownMcp: true,
  });

  // 2. Studio Super Agent creating a game must NOT stamp mcpOrigin or surface in externalTasks even after chat deletion.
  const createdStudio: any = await phase1.callKernel(
    'opendesign_project_write',
    {
      action: 'create',
      studio: 'game',
      title: 'Native Studio Game',
      params: { prompt: 'Built inside OpenDesign Super Agent' },
    },
    superAgentHostContext('codex'),
    { channel: 'mcp', mcpChannel: 'mcp_http', callerSurface: 'studio_super_agent' },
  );
  const studioGameId = createdStudio.id ?? createdStudio.game?.id;
  await games.status(studioGameId, 'ready');
  const studioCard = await games.get(studioGameId);
  assert.equal(studioCard.mcpOrigin, undefined);

  const studioChat = await superAgent.create({
    title: 'Native Studio Game',
    intent: 'game',
    initialArtifact: {
      id: `game:${studioGameId}`,
      kind: 'game-project',
      projectId: studioGameId,
      title: 'Native Studio Game',
      url: `/api/games/${studioGameId}/play/index.html`,
    },
  });
  await superAgent.remove(studioChat.id);

  // 3. Legacy pre-upgrade unlinked ready game (no mcpOrigin, no studio marker) surfaces in externalTasks; untouched draft does not.
  const legacyReady = await games.create({ prompt: 'Legacy Ready MCP Game', genre: 'casual', style: null, setting: null, multiplayer: false });
  await games.status(legacyReady.game.id, 'ready');
  const untouchedDraft = await games.create({ prompt: 'Abandoned Blank Draft', genre: 'casual', style: null, setting: null, multiplayer: false });

  // 4. Remixing an external MCP game must NOT inherit mcpOrigin onto the new copy.
  const remixed = await games.remix(extGameId);
  await games.markStudioOrigin(remixed.game.id);
  const remixedCard = await games.get(remixed.game.id);
  assert.equal(remixedCard.mcpOrigin, undefined);

  const listing1 = await superAgent.listWithExternal();
  const listedIds1 = listing1.externalTasks.map(item => item.projectId);
  assert.ok(listedIds1.includes(extGameId), 'explicit external MCP game should appear in externalTasks');
  assert.ok(listedIds1.includes(legacyReady.game.id), 'legacy unlinked ready game should appear in externalTasks');
  assert.ok(!listedIds1.includes(studioGameId), 'Studio-originated game must not appear in externalTasks');
  assert.ok(!listedIds1.includes(untouchedDraft.game.id), 'untouched draft must not appear in externalTasks');
  assert.ok(!listedIds1.includes(remixed.game.id), 'Studio remix must not inherit external MCP mirror status');

  // 5. Dismissing hides from Tasks without deleting the game; fresh external MCP touch unhides it.
  assert.equal(await games.setSidebarHidden(extGameId, true), true);
  const listingHidden = await superAgent.listWithExternal();
  assert.ok(!listingHidden.externalTasks.some(item => item.projectId === extGameId));
  assert.equal((await games.get(extGameId)).id, extGameId);

  await phase1.callKernel(
    'opendesign_present',
    { target: 'artifact', studio: 'game', projectId: extGameId },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );
  const listingUnhidden = await superAgent.listWithExternal();
  const reappeared = listingUnhidden.externalTasks.find(item => item.projectId === extGameId);
  assert.ok(reappeared);
  assert.equal(reappeared.origin?.lastAction, 'presented');

  // 6. Explicit takeover creates a local Super Agent chat and deduplicates the game out of externalTasks immediately.
  const handoffChat = await superAgent.create({
    title: 'Desk Escape',
    intent: 'game',
    initialArtifact: {
      id: `game:${extGameId}`,
      kind: 'game-project',
      projectId: extGameId,
      title: 'Desk Escape',
      url: `/api/games/${extGameId}/play/index.html`,
    },
    externalHandoff: {
      studio: 'game',
      projectId: extGameId,
      title: 'Desk Escape',
      origin: reappeared.origin,
      handedOffAt: Date.now(),
    },
  });
  assert.equal(handoffChat.externalHandoff?.projectId, extGameId);
  assert.equal(handoffChat.projectKind, 'game');

  const listingAfterTakeover = await superAgent.listWithExternal();
  assert.ok(listingAfterTakeover.conversations.some(item => item.id === handoffChat.id));
  assert.ok(!listingAfterTakeover.externalTasks.some(item => item.projectId === extGameId));
});

test('HTTP Studio create and remix stay out of externalTasks while allowing later external MCP mutations to surface them', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opengame-ext-mirror-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const store = new WorkspaceStore(dir);
  const server = await startServer(store, 0, { editor: false });
  t.after(() => server.close());
  const { previewUrl } = await server.info();
  const baseUrl = new URL(previewUrl).origin;

  const games = gameProjectsFor(dir, repoRoot);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => baseUrl,
    nativeUrl: () => undefined,
  });
  const superAgent = superAgentConversations(store);

  // Create a native Studio game over HTTP and mark it ready.
  const createRes = await fetch(`${baseUrl}/motion-api/games`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ prompt: 'Studio HTTP Native Game', genre: 'casual', multiplayer: false }),
  });
  assert.equal(createRes.status, 201);
  const createdPayload: any = await createRes.json();
  const httpCreatedId: string = createdPayload.game.id;
  await games.status(httpCreatedId, 'ready');

  // Seed an external MCP game, then remix it via Studio's HTTP remix route.
  const antigravityHost = identifyHost({ name: 'antigravity', version: '2.1.0' });
  const extCreated: any = await phase1.callKernel(
    'opendesign_project_write',
    {
      action: 'create',
      studio: 'game',
      title: 'External Original',
      params: { prompt: 'External game to remix' },
    },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );
  const extOriginalId: string = extCreated.id ?? extCreated.game?.id;

  const remixRes = await fetch(`${baseUrl}/motion-api/games/${encodeURIComponent(extOriginalId)}/remix`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({}),
  });
  assert.equal(remixRes.status, 201);
  const remixedPayload: any = await remixRes.json();
  const httpRemixedId: string = remixedPayload.game.id;

  // Neither the HTTP-created game nor the HTTP-remixed copy should leak into externalTasks.
  const beforeExternalEdit = await superAgent.listWithExternal();
  const externalIdsBefore = beforeExternalEdit.externalTasks.map(item => item.projectId);
  assert.ok(externalIdsBefore.includes(extOriginalId));
  assert.ok(!externalIdsBefore.includes(httpCreatedId), 'HTTP Studio create must not appear in externalTasks');
  assert.ok(!externalIdsBefore.includes(httpRemixedId), 'HTTP Studio remix must not appear in externalTasks');

  // If an external MCP client later edits the HTTP-remixed copy, recordExternalMcpOrigin must override studio origin.
  const claudeHost = identifyHost({ name: 'claude-code', version: '1.0.0' });
  await phase1.callKernel(
    'opendesign_project_write',
    { action: 'set_status', studio: 'game', projectId: httpRemixedId, status: 'ready' },
    claudeHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );

  const afterExternalEdit = await superAgent.listWithExternal();
  const promotedMirror = afterExternalEdit.externalTasks.find(item => item.projectId === httpRemixedId);
  assert.ok(promotedMirror, 'external MCP edit should surface a previously Studio-remixed game');
  assert.equal(promotedMirror.origin?.hostAgent, 'claude');
  assert.deepEqual(describeExternalMcpOrigin(promotedMirror.origin), {
    brandId: 'claude-code',
    label: 'Claude Code',
    isKnownMcp: true,
  });
});

test('deleting a handed-off chat still marks non-handoff game artifacts as Studio-originated while preserving external games', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opengame-ext-mirror-delete-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const store = new WorkspaceStore(dir);
  const games = gameProjectsFor(dir, repoRoot);
  const superAgent = superAgentConversations(store);

  // Legacy unlinked external game (no explicit mcpOrigin) handed off into a Super Agent chat.
  const legacyExternal = await games.create({ prompt: 'Legacy Handed-Off Game', genre: 'casual', style: null, setting: null, multiplayer: false });
  await games.status(legacyExternal.game.id, 'ready');

  // A second non-handoff workspace game attached to the same conversation later.
  const sideStudioGame = await games.create({ prompt: 'Secondary Studio Game', genre: 'casual', style: null, setting: null, multiplayer: false });
  await games.status(sideStudioGame.game.id, 'ready');

  // A third game with explicit mcpOrigin also attached to the same conversation must stay external.
  const secondExplicitExt = await games.create({ prompt: 'Second External MCP Game', genre: 'casual', style: null, setting: null, multiplayer: false });
  await games.status(secondExplicitExt.game.id, 'ready');
  await games.recordExternalMcpOrigin(secondExplicitExt.game.id, {
    hostAgent: 'codex',
    clientName: 'codex',
    transport: 'mcp_stdio',
    firstSeenAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
    lastAction: 'created',
  });

  const handoffChat = await superAgent.create({
    title: 'Legacy Handed-Off Game',
    intent: 'game',
    initialArtifact: {
      id: `game:${legacyExternal.game.id}`,
      kind: 'game-project',
      projectId: legacyExternal.game.id,
      title: 'Legacy Handed-Off Game',
      url: `/api/games/${legacyExternal.game.id}/play/index.html`,
    },
    externalHandoff: {
      studio: 'game',
      projectId: legacyExternal.game.id,
      title: 'Legacy Handed-Off Game',
      handedOffAt: Date.now(),
    },
  });

  await superAgent.update(handoffChat.id, {
    addArtifact: {
      id: `game:${sideStudioGame.game.id}`,
      kind: 'game-project',
      projectId: sideStudioGame.game.id,
      title: 'Secondary Studio Game',
      url: `/api/games/${sideStudioGame.game.id}/play/index.html`,
    },
  });
  await superAgent.update(handoffChat.id, {
    addArtifact: {
      id: `game:${secondExplicitExt.game.id}`,
      kind: 'game-project',
      projectId: secondExplicitExt.game.id,
      title: 'Second External MCP Game',
      url: `/api/games/${secondExplicitExt.game.id}/play/index.html`,
    },
  });

  await superAgent.remove(handoffChat.id);

  const afterDelete = await superAgent.listWithExternal();
  const idsAfterDelete = afterDelete.externalTasks.map(item => item.projectId);
  assert.ok(idsAfterDelete.includes(legacyExternal.game.id), 'handed-off external game should resurface when its handoff chat is deleted');
  assert.ok(idsAfterDelete.includes(secondExplicitExt.game.id), 'explicit external MCP game artifact should remain external after chat deletion');
  assert.ok(!idsAfterDelete.includes(sideStudioGame.game.id), 'non-handoff game artifact must be marked Studio-originated on handoff chat deletion');
});
