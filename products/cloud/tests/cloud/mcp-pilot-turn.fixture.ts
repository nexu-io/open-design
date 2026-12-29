import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthContext, WorkspaceRole } from '../../src/contracts/auth.ts';
import { InMemoryAuthStore, type AuthEnv } from '../../src/auth/index.ts';
import { signPilotTurnToken, type PilotShelfRevisions, type PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import type { PilotDesignCreation, PilotGameCreation } from '../../src/mcp/pilot-game-kernel.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import type { AmrIdentityClient, AmrIdentityLookupResult, AmrWorkspaceSnapshot } from '../../src/auth/amr-identity.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { InMemoryMcpSessionStore, McpToolDispatcher, createMcpHttpRoutes } from '../../src/mcp/index.ts';

export const SECRET = '0'.repeat(32);
export const GAME_ID = 'game-1';
export const project = { studio: 'game', projectId: GAME_ID };

export function makeConfig(): AppConfig {
  return parseConfig({
    APP_PRODUCT: 'opengame',
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'openmotion-cloud',
    SESSION_SECRET: SECRET,
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
}

/** The grant `issuePilotTurnTokens` would have started for these claims. */
export function seedGrant(store: InMemoryAuthStore, claims: PilotTurnClaims): void {
  store.pilotTurnGrants.set(claims.turnId, {
    ...claims,
    refreshNonceHash: '0'.repeat(64),
    generation: 0,
    rotatedAt: null,
    expiresAt: new Date(Date.now() + 3_600_000),
    revokedAt: null,
    createdAt: new Date(),
  });
}

type BridgeCall = {
  claims: PilotTurnClaims;
  call: { gameId: string; name: string; args: Record<string, unknown>; write: boolean; revisions: PilotShelfRevisions };
};

/** AMR's answer for the person's workspace: a member with the given write access. */
export function amrWorkspace(effectiveWriteAccess: AmrWorkspaceSnapshot['effectiveWriteAccess']): AmrIdentityLookupResult {
  return {
    kind: 'ok',
    data: {
      active: true, status: 'active', authUserId: 'auth-1', appUserId: 'app-1', email: null, name: null, image: null,
      workspace: {
        workspaceId: 'amr-ws-1', workspaceName: 'Team', workspaceType: 'team', workspaceMemberId: 'member-1',
        role: 'member', lifecycleState: 'active', effectiveWriteAccess,
      },
    },
  };
}

export function setup(options: {
  active?: boolean; activeError?: Error; withBridge?: boolean; bridgeError?: Error; role?: WorkspaceRole;
  omitGetDesign?: boolean;
  htmlCommunityEnabled?: boolean;
  billingPlan?: string;
  htmlCommunity?: import('../../src/services/html-community/service.ts').HtmlCommunityService;
  /** AMR's live answer for the person's workspace; without it the turn uses the local membership only. */
  amr?: () => Promise<AmrIdentityLookupResult>;
} = {}) {
  const config = { ...makeConfig(), HTML_COMMUNITY_ENABLED: options.htmlCommunityEnabled ?? true };
  const store = new InMemoryAuthStore();
  const tenant = store.seedWorkspace({ displayName: 'Pilot Tester', ...(options.role ? { role: options.role } : {}) });
  if (options.amr) (tenant.workspace as { externalWorkspaceId: string | null }).externalWorkspaceId = 'amr-ws-1';
  const stops: Array<{ claims: PilotTurnClaims; reason: string }> = [];
  const claims: PilotTurnClaims = {
    workspaceId: tenant.workspace.id,
    userId: tenant.user.id,
    chatId: 'chat-1',
    turnId: 'turn-1',
  };
  const activeChecks: PilotTurnClaims[] = [];
  const bridgeCalls: BridgeCall[] = [];
  const creations: Array<{ claims: PilotTurnClaims; call: PilotGameCreation | PilotDesignCreation }> = [];
  const motionCalls: Array<{ name: string; auth: AuthContext; args: Record<string, unknown> }> = [];
  const assetCalls: Array<{ action: string; auth: AuthContext; args: Record<string, unknown> }> = [];
  const indexCalls: Array<{ claims: PilotTurnClaims; call: import('../../src/mcp/tool-dispatcher.ts').CloudAssetIndexCall }> = [];
  const applyDesignSystemCalls: Array<{
    claims: PilotTurnClaims;
    call: {
      projectId: string;
      designSystemId: string;
      requestId?: string;
      expectedRevision?: string;
      revisions: PilotShelfRevisions;
    };
  }> = [];
  const publicationStatusCalls: Array<{ auth: AuthContext; gameId: string }> = [];
  const SAMPLE_ASSET_ID = '00000000-0000-4000-8000-000000000a01';
  const SAMPLE_VERSION_ID = '00000000-0000-4000-8000-000000000b01';
  const withBridge = options.withBridge ?? true;
  const auth = {
    config,
    store,
    ...(withBridge
      ? {
          isPilotTurnActive: async (c: PilotTurnClaims) => {
            activeChecks.push(c);
            if (options.activeError) throw options.activeError;
            return options.active ?? true;
          },
          stopPilotTurn: async (c: PilotTurnClaims, reason: string) => {
            stops.push({ claims: c, reason });
          },
        }
      : {}),
    ...(options.amr ? { amrIdentity: { lookupIdentity: options.amr } as unknown as AmrIdentityClient } : {}),
  };
  const motion = (name: string) => async (auth: AuthContext, args: Record<string, unknown>) => {
    motionCalls.push({ name, auth, args });
    return { ok: true, name };
  };
  const dispatcher = new McpToolDispatcher(config, {
    htmlCommunity: options.htmlCommunity,
    authStore: store,
    gateway: options.billingPlan ? {
      getBillingSummary: async () => ({ plan: options.billingPlan!, mediaEntitlement: 'unknown' }),
    } as unknown as import('../../src/services/model-gateway.ts').PlatformModelGateway : undefined,
    projects: {
      getProject: motion('getProject'),
      createProject: motion('createProject'),
      editProject: motion('editProject'),
      openPreview: motion('openPreview'),
      manageProject: motion('manageProject'),
    },
    versions: {
      listVersions: motion('listVersions'),
      restoreVersion: motion('restoreVersion'),
    },
    catalog: {
      listTemplates: async (a, args) => {
        motionCalls.push({ name: 'listTemplates', auth: a, args });
        return {
          source: 'prism',
          catalogVersion: 'v1',
          total: 1,
          templates: [{
            id: 'product-launch',
            title: 'Product Launch',
            subtitle: 'Promo',
            description: 'Clean product launch trailer',
            collection: 'builtin',
            kind: 'builtin',
            tags: ['promo'],
            hasHtmlProject: true,
          }],
        };
      },
      getTemplate: async (a, args) => {
        motionCalls.push({ name: 'getTemplate', auth: a, args });
        return {
          id: args.templateId,
          title: 'Product Launch',
          instructions: 'Clone using openmotion_create_project with projectType=template and the templateId above.',
        };
      },
      listSkills: async (a, args) => {
        motionCalls.push({ name: 'listSkills', auth: a, args });
        return {
          source: 'library-skills',
          skillVersion: 'sv1',
          total: 1,
          skills: [{ id: 'brand-promo', kind: 'skill', title: 'Brand Promo', description: 'Kinetic brand film', tags: ['brand'], files: ['SKILL.md'] }],
        };
      },
      getSkill: async (a, args) => {
        motionCalls.push({ name: 'getSkill', auth: a, args });
        return {
          id: args.skillId,
          nextStep: 'When a new project is needed, use openmotion_create_project with projectType=natural_language.',
          motionDocument: { path: 'SKILL.md', content: '# Brand Promo' },
        };
      },
    },
    exports: { exportRequest: motion('exportRequest'), exportCancel: motion('exportCancel') },
    assets: {
      async handleAssetsUse(a, args) {
        assetCalls.push({ action: String(args.action ?? ''), auth: a, args });
        if (args.action === 'list') {
          return {
            assets: [{ id: SAMPLE_ASSET_ID, name: 'Hero Sprite', modality: 'image', currentVersionId: SAMPLE_VERSION_ID, versions: [] }],
            total: 1,
            nextOffset: null,
          };
        }
        if (args.action === 'get') {
          const vid = typeof args.versionId === 'string' ? args.versionId : SAMPLE_VERSION_ID;
          return {
            asset: {
              id: String(args.assetId ?? SAMPLE_ASSET_ID),
              name: 'Hero Sprite',
              modality: 'image',
              currentVersionId: SAMPLE_VERSION_ID,
              versions: [{ id: vid, mimeType: 'image/png', model: 'flux-pro' }],
            },
            version: { id: vid, mimeType: 'image/png', model: 'flux-pro' },
          };
        }
        if (args.action === 'read') {
          return {
            assetId: args.assetId,
            versionId: args.versionId,
            mimeType: 'image/png',
            bytes: 128,
            content: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
          };
        }
        if (args.action === 'update') {
          return { asset: { id: args.assetId, ...(args.changes as Record<string, unknown>) } };
        }
        throw new CloudError('INVALID_ARGUMENT', `Unexpected asset action ${String(args.action)}`, { status: 400 });
      },
      async importFromPublicUrl(a, input) {
        assetCalls.push({ action: 'importFromPublicUrl', auth: a, args: input as unknown as Record<string, unknown> });
        return { jobId: 'ingest-job-1', state: 'queued', url: input.url, name: input.name };
      },
    },
    gamePublication: {
      async status(a: AuthContext, gameId: string) {
        publicationStatusCalls.push({ auth: a, gameId });
        return {
          targetKind: 'game',
          targetId: gameId,
          projectId: gameId,
          title: 'Mounted Game',
          entryPath: 'index.html',
          accountSignedIn: true,
          accountState: 'signed-in',
          publications: [],
          deployments: [],
          active: null,
          freshness: 'unknown',
        };
      },
    } as unknown as import('../../src/services/game-web-publish.ts').GameWebPublishService,
    designPublication: {
      async status(actor: AuthContext, designId: string, _revision?: string, opts?: { allowPilotTurn?: boolean }) {
        assert.equal(opts?.allowPilotTurn, true);
        publicationStatusCalls.push({ auth: actor, gameId: `design:${designId}` });
        return {
          targetKind: 'design',
          targetId: designId,
          projectId: designId,
          title: 'Launch Deck',
          entryPath: 'index.html',
          accountSignedIn: true,
          accountState: 'signed-in',
          publications: [],
          deployments: [],
          active: null,
          freshness: 'unknown',
        };
      },
    } as unknown as import('../../src/services/design-web-publish.ts').DesignWebPublishService,
    pilotGames: {
      async callGameTool(c, call) {
        bridgeCalls.push({ claims: c, call });
        if (options.bridgeError) throw options.bridgeError;
        const revision = call.revisions.single ?? null;
        if (call.name === 'openmotion_game_get') return { id: call.args.id, title: 'Mounted Game', status: 'ready', genre: 'casual', orientation: 'landscape', cover: 'assets/cover.png', files: ['index.html'], revision };
        return { id: call.args.id, revision, ok: true };
      },
      async createGame(c, call) {
        creations.push({ claims: c, call });
        if (options.bridgeError) throw options.bridgeError;
        return { studio: 'game', projectId: 'game-new', mount: { path: '/workspace/projects/game-new/', writable: true } };
      },
      async createDesign(c, call) {
        creations.push({ claims: c, call });
        if (options.bridgeError) throw options.bridgeError;
        return { studio: 'design', projectId: 'design-new', mount: { path: '/workspace/projects/design-new/', writable: true } };
      },
      async listGames(_c, listOpts) {
        return {
          studio: 'game',
          total: 1,
          games: [{ id: GAME_ID, projectId: GAME_ID, title: 'Mounted Game', status: 'ready', access: 'rw', mount: { path: `/workspace/projects/${GAME_ID}/`, writable: true } }],
          nextCursor: null,
          ...(listOpts?.limit !== undefined ? { limit: listOpts.limit } : {}),
        };
      },
      async getGameVersions(_c, call) {
        const rev = call.revisions.single ?? null;
        return {
          studio: 'game',
          projectId: call.gameId,
          versioningSupported: false,
          currentRevision: rev,
          versions: rev ? [{ versionId: rev, revision: rev, current: true }] : [],
        };
      },
      ...(options.omitGetDesign ? {} : {
        async getDesign(_c: PilotTurnClaims, projectId: string) {
          if (projectId === 'unmounted-design') {
            throw Object.assign(new Error('Design unmounted-design is not mounted in this conversation.'), { status: 403, code: 'project_not_mounted' });
          }
          return {
            studio: 'design',
            projectId,
            title: 'Launch Deck',
            scenario: 'deck',
            entry: 'index.html',
            revision: 'rev-d1',
            access: 'rw',
            mount: { path: `/workspace/projects/${projectId}/`, writable: true },
          };
        },
      }),
      async applyDesignSystem(c, call) {
        applyDesignSystemCalls.push({ claims: c, call });
        if (options.bridgeError) throw options.bridgeError;
        return {
          studio: 'design',
          projectId: call.projectId,
          designSystemId: call.designSystemId,
          files: ['DESIGN.md', 'tokens.css', 'index.html'],
          linkedEntry: 'index.html',
          revision: 'rev-d2',
        };
      },
      async indexGameAssets(c, call) {
        indexCalls.push({ claims: c, call });
        if (options.bridgeError) throw options.bridgeError;
        if (call.outputPath !== undefined) {
          const jobId = 'shelfidx__' + 'a'.repeat(64);
          return {
            source: 'conversation_outputs',
            queued: call.checkJobId ? 0 : 1,
            receipts: [{ path: call.outputPath, status: 'pending', jobId }],
          };
        }
        return {
          studio: 'game',
          projectId: call.gameId,
          revision: call.revisions.single ?? 'rev-42',
          indexedPaths: call.paths ? [...call.paths] : ['assets/hero.png'],
          queued: call.paths ? call.paths.length : 1,
        };
      },
    },
  });
  const app = createMcpHttpRoutes({ config, dispatcher, sessionStore: new InMemoryMcpSessionStore(), auth });
  seedGrant(store, claims);
  return { config, store, tenant, claims, dispatcher, token: signPilotTurnToken(claims, SECRET, { ttlSec: 3600 }), app, auth, activeChecks, bridgeCalls, creations, motionCalls, assetCalls, indexCalls, applyDesignSystemCalls, publicationStatusCalls, stops, SAMPLE_ASSET_ID, SAMPLE_VERSION_ID };
}

export async function rpc(
  app: Hono<AuthEnv>,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request('https://motion.example.test/mcp', {
    method: 'POST',
    headers: {
      Host: 'motion.example.test',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

type ToolResult = {
  result: {
    isError?: boolean;
    structuredContent: Record<string, unknown> & {
      error?: { code: string; message: string; status: number; applied?: unknown; details?: Record<string, unknown> };
    };
  };
};

export async function callTool(
  app: Hono<AuthEnv>,
  token: string,
  name: string,
  args: Record<string, unknown>,
  revision: string | null = 'rev-42',
): Promise<ToolResult> {
  const res = await rpc(
    app,
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { Authorization: `Bearer ${token}`, ...(revision === null ? {} : { 'X-Shelf-Revision': revision }) },
  );
  assert.equal(res.status, 200);
  return (await res.json()) as ToolResult;
}
