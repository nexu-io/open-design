import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cloudFeatures } from '../../packages/opentv-shared/cloud-features.ts';
import { externalGameTools } from '../../shared/external-game-mcp.ts';
import { normalizeToolInput, validateInput } from '../../shared/phase1-tools.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  InMemoryMcpSessionStore,
  McpStreamableHttpHandler,
  McpToolDispatcher,
  type PilotTvPort,
} from '../../src/mcp/index.ts';
import { createExternalGameTool } from '../../src/services/external-game-projects.ts';

function makeOAuthAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: '59b6943e-e0b1-4e5c-9158-a8f63d2875f1',
    externalWorkspaceId: 'amr-ws-tv-1',
    userId: '11111111-2222-4333-8444-555555555555',
    appUserId: 'amr-user-tv-1',
    role: 'owner',
    scopes: ['mcp:tools', 'assets:read', 'media:generate', 'projects:read', 'projects:write'],
    authMode: 'oidc',
    authMethod: 'oauth_bearer',
    effectiveWriteAccess: 'writable',
    ...overrides,
  };
}

function makeFakeTvPort(): { port: PilotTvPort; calls: Record<string, number> } {
  const calls = { listProjects: 0, getCanvas: 0, createProject: 0, authorCanvas: 0, previewQuote: 0 };
  const sampleGraph = {
    aspectRatio: '9:16',
    nodes: [
      { id: 'script-1', type: 'script', data: { label: 'Opening', prompt: 'Neon alley rain' } },
      { id: 'img-1', type: 'image', data: { label: 'Hero', prompt: 'Cyberpunk detective', model: 'nano-banana-3' } },
    ],
    edges: [{ id: 'e1', source: 'script-1', target: 'img-1' }],
  };
  const port: PilotTvPort = {
    async listProjects() {
      calls.listProjects += 1;
      return {
        projects: [
          {
            projectId: 'tv-proj-1',
            name: 'Neon Detective',
            canvasId: 'can-1',
            revision: '3',
            aspectRatio: '9:16',
            nodeCount: 2,
            edgeCount: 1,
            embedPath: '/opentv-app/projects/tv-proj-1/canvas/can-1?cloud=1&embed=studio',
            updatedAt: '2026-12-22T00:00:00.000Z',
          },
        ],
        nextCursor: null,
      };
    },
    async getCanvas(_actor, input) {
      calls.getCanvas += 1;
      return {
        projectId: input.projectId,
        canvasId: input.canvasId ?? 'can-1',
        name: 'Neon Detective',
        revision: '3',
        aspectRatio: '9:16',
        graph: sampleGraph,
        embedPath: `/opentv-app/projects/${input.projectId}/canvas/${input.canvasId ?? 'can-1'}?cloud=1&embed=studio`,
      };
    },
    async createProject(_actor, input) {
      calls.createProject += 1;
      return {
        projectId: 'tv-proj-new',
        canvasId: 'can-new',
        name: input.name,
        revision: '1',
        aspectRatio: input.aspectRatio ?? '9:16',
        stage: 'script',
        nodeCount: 0,
        edgeCount: 0,
        readyCount: 0,
        embedPath: '/opentv-app/projects/tv-proj-new/canvas/can-new?cloud=1&embed=studio',
      };
    },
    async authorCanvas(_actor, input) {
      calls.authorCanvas += 1;
      return {
        requestId: input.requestId,
        projectId: input.projectId,
        canvasId: input.canvasId ?? 'can-1',
        revision: '4',
        nodeCount: 2,
        edgeCount: 1,
        graph: sampleGraph,
        embedPath: `/opentv-app/projects/${input.projectId}/canvas/${input.canvasId ?? 'can-1'}?cloud=1&embed=studio`,
      };
    },
    async previewQuote(_actor, input) {
      calls.previewQuote += 1;
      return {
        quoteId: 'quote-ext-1',
        projectId: input.projectId,
        canvasId: input.canvasId,
        batchId: input.batchId,
        expectedRevision: input.expectedRevision,
        nodeId: input.nodeId,
        inputFingerprint: 'fp-ext-1',
        baselineCost: '12',
        retakeCap: '2',
        currency: 'credits',
        items: [{ nodeId: 'img-1', model: 'nano-banana-3', cost: '12' }],
        status: 'pending',
        expiresAt: '2026-12-23T00:00:00.000Z',
      };
    },
    async getQuoteStatus() {
      return null;
    },
    async executeStageProduce() {
      throw new Error('executeStageProduce must not run without confirmation');
    },
  };
  return { port, calls };
}

async function rpc(handler: McpStreamableHttpHandler, auth: AuthContext, method: string, params: Record<string, unknown> = {}) {
  const req = new Request('https://open-design.example.test/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const res = await handler.handle(req, auth);
  assert.equal(res.status, 200);
  return (await res.json()) as { result?: Record<string, unknown>; error?: { message: string } };
}

describe('Unified External Streamable HTTP MCP for OpenTV (Option B)', () => {
  it('hides the redundant project-PAT RemoteMcp tab in cloud TV Studio features', () => {
    assert.equal(cloudFeatures.RemoteMcp, false);
  });

  it('exposes TV Studio tools on unified /mcp for OAuth clients and runs read/create/author/verify/quote with workspace isolation', async () => {
    const fakeTv = makeFakeTvPort();
    const config = parseConfig({
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
      APP_PRODUCT: 'opengame',
      APP_PUBLIC_ORIGIN: 'https://open-design.example.test',
    });
    const externalGameTool = createExternalGameTool({
      appOrigin: 'https://open-design.example.test',
      tv: fakeTv.port,
    });
    const dispatcher = new McpToolDispatcher(config, { pilotTv: fakeTv.port });
    const handler = new McpStreamableHttpHandler({
      config,
      dispatcher,
      sessionStore: new InMemoryMcpSessionStore(),
      externalGameTool,
    });

    const auth = makeOAuthAuth();

    // 1. tools/list exposes unified TV tools over OAuth /mcp
    const listed = await rpc(handler, auth, 'tools/list');
    const toolNames = ((listed.result?.tools as Array<{ name: string }>) ?? []).map(t => t.name);
    assert.ok(toolNames.includes('opendesign_project_read'));
    assert.ok(toolNames.includes('opendesign_project_write'));
    assert.ok(toolNames.includes('opendesign_studio_action'));
    assert.ok(toolNames.includes('opendesign_verify'));

    // 2. Read-only OAuth scope hides project_write while keeping read, verify, and studio_action (for dryRun quote)
    const readOnlyAuth = makeOAuthAuth({ scopes: ['mcp:tools', 'projects:read'], effectiveWriteAccess: 'read_only' });
    const roListed = await rpc(handler, readOnlyAuth, 'tools/list');
    const roNames = ((roListed.result?.tools as Array<{ name: string }>) ?? []).map(t => t.name);
    assert.ok(roNames.includes('opendesign_project_read'));
    assert.ok(roNames.includes('opendesign_verify'));
    assert.ok(roNames.includes('opendesign_studio_action'));
    assert.ok(!roNames.includes('opendesign_project_write'));

    // Read-only OAuth cannot call canvas_author (write), but CAN call stage_produce(dryRun=true)
    const roAuthor = await rpc(handler, readOnlyAuth, 'tools/call', {
      name: 'opendesign_studio_action',
      arguments: {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        requestId: 'req-ro-1',
        params: { expectedRevision: '3', graph: { nodes: [], edges: [] } },
      },
    });
    assert.equal(roAuthor.result?.isError, true);
    assert.equal(fakeTv.calls.authorCanvas, 0);

    const roQuote = await rpc(handler, readOnlyAuth, 'tools/call', {
      name: 'opendesign_studio_action',
      arguments: {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: { dryRun: true, batchId: 'b-ro-1' },
      },
    });
    assert.notEqual(roQuote.result?.isError, true, JSON.stringify(roQuote));
    assert.equal(fakeTv.calls.previewQuote, 1);

    // 3. Full OAuth flow: list -> create -> get -> canvas_author -> canvas_audit -> returns studioUrl
    const listRes = await rpc(handler, auth, 'tools/call', {
      name: 'opendesign_project_read',
      arguments: { studio: 'tv', action: 'list' },
    });
    assert.notEqual(listRes.result?.isError, true);
    assert.equal(fakeTv.calls.listProjects, 1);

    const createRes = await rpc(handler, auth, 'tools/call', {
      name: 'opendesign_project_write',
      arguments: { studio: 'tv', action: 'create', title: 'My Cloud Drama', requestId: 'tv-ext-create-1', aspectRatio: '9:16' },
    });
    assert.notEqual(createRes.result?.isError, true, JSON.stringify(createRes));
    const createdPayload = createRes.result?.structuredContent as Record<string, unknown>;
    assert.equal(createdPayload.studio, 'tv');
    assert.equal(createdPayload.projectId, 'tv-proj-new');
    assert.match(String(createdPayload.studioUrl), /^https:\/\/open-design\.example\.test\/studios\/tv\/projects\/tv-proj-new\/canvas\/can-new/);

    const authorRes = await rpc(handler, auth, 'tools/call', {
      name: 'opendesign_studio_action',
      arguments: {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'can-1',
        action: 'canvas_author',
        requestId: 'tv-ext-author-1',
        params: {
          expectedRevision: '3',
          graph: {
            aspectRatio: '9:16',
            nodes: [{ id: 's1', type: 'script', data: { label: 'Beat 1', prompt: 'Rain on neon glass' } }],
            edges: [],
          },
        },
      },
    });
    assert.notEqual(authorRes.result?.isError, true, JSON.stringify(authorRes));
    assert.equal(fakeTv.calls.authorCanvas, 1);

    const verifyRes = await rpc(handler, auth, 'tools/call', {
      name: 'opendesign_verify',
      arguments: { studio: 'tv', verifier: 'canvas_audit', projectId: 'tv-proj-1', canvasId: 'can-1' },
    });
    assert.notEqual(verifyRes.result?.isError, true, JSON.stringify(verifyRes));
    const verifyPayload = verifyRes.result?.structuredContent as Record<string, unknown>;
    assert.equal(verifyPayload.studio, 'tv');
    assert.match(String(verifyPayload.studioUrl), /\/studios\/tv\/projects\/tv-proj-1/);
  });

  it('keeps external schemas strict (rejects studio="motion" and cross-studio fields)', () => {
    const readTool = externalGameTools.find(t => t.name === 'opendesign_project_read')!;
    const writeTool = externalGameTools.find(t => t.name === 'opendesign_project_write')!;
    validateInput(readTool.inputSchema, { studio: 'tv', action: 'list' });
    validateInput(readTool.inputSchema, { studio: 'tv', action: 'get', projectId: 'tv-1', canvasId: 'c1' });
    validateInput(writeTool.inputSchema, { studio: 'tv', action: 'create', title: 'TV Drama', requestId: 'r1', aspectRatio: '16:9' });
    assert.throws(() => validateInput(readTool.inputSchema, { studio: 'motion', action: 'list' }));
    assert.throws(() => validateInput(writeTool.inputSchema, { studio: 'tv', action: 'create', title: 'Bad', requestId: 'r2', scenario: 'deck' }));

    // Regression: multi-value studio enums on game/design read branches preserve normalization and exact field errors
    const normalized = normalizeToolInput(readTool.inputSchema, {
      studio: ' game ',
      action: ' list ',
      projectId: null,
    });
    assert.deepEqual(normalized, { studio: 'game', action: 'list' });
    validateInput(readTool.inputSchema, normalized);

    assert.throws(
      () => validateInput(readTool.inputSchema, { studio: 'game', action: 'get' }),
      (err: unknown) => err instanceof Error && err.message.includes('projectId') && !err.message.includes('must match one action'),
    );

    // Unknown TV field `view` is rejected instead of silently ignored
    assert.throws(() => validateInput(readTool.inputSchema, { studio: 'tv', action: 'get', projectId: 'tv-1', view: 'jobs' }));
  });
});
