import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_MCP_RELAY_TIMEOUT_MS, resolveMcpRelayTimeoutMs } from '../../gateway/mcp-http-relay.ts';
import { publicToolName } from '../../shared/public-names.mjs';
import { InMemoryAuthStore } from '../../src/auth/index.ts';
import { PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { McpToolDispatcher, type McpDomainPorts } from '../../src/mcp/tool-dispatcher.ts';
import {
  DEFAULT_MCP_TOOL_TIMEOUT_MS,
  LONG_MCP_TOOL_TIMEOUT_MS,
  isReadOnlyMcpToolCall,
  resolveMcpToolTimeoutMs,
} from '../../src/mcp/tool-timeout.ts';

function makeConfig(): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'opendesign-cloud',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opendesign',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
}

describe('MCP per-tool hard timeout and relay budget (OPEND-7590)', () => {
  it('enforces per-tool hard timeout: marks read tools retryable, withholds retryable on unknown-outcome writes, and keeps relay budget > 30m', async () => {
    const assetsUse = publicToolName('motion_assets_use');
    const mediaUse = publicToolName('motion_media_use');
    const getProject = publicToolName('motion_get_project');
    const editProject = publicToolName('motion_edit_project');

    assert.equal(resolveMcpToolTimeoutMs('opendesign_file_read'), DEFAULT_MCP_TOOL_TIMEOUT_MS);
    assert.equal(resolveMcpToolTimeoutMs('opendesign_publish'), LONG_MCP_TOOL_TIMEOUT_MS);
    assert.equal(resolveMcpToolTimeoutMs(assetsUse), LONG_MCP_TOOL_TIMEOUT_MS);
    assert.equal(resolveMcpToolTimeoutMs('opendesign_file_read', 1234), 1234);
    assert.equal(isReadOnlyMcpToolCall(getProject, {}), true);
    assert.equal(isReadOnlyMcpToolCall(editProject, {}), false);
    assert.equal(isReadOnlyMcpToolCall('opendesign_publish', {}), false);
    assert.equal(isReadOnlyMcpToolCall(assetsUse, { action: 'list' }), true);
    assert.equal(isReadOnlyMcpToolCall(assetsUse, { action: 'generate' }), false);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'inspect' }), true);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'models' }), true);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'estimate' }), true);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'status' }), true);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'generate' }), false);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'cancel' }), false);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'resume' }), false);
    assert.equal(isReadOnlyMcpToolCall(mediaUse, { action: 'retry_save' }), false);

    // Relay default must exceed the 15m 3D/World and 30m video tool budgets.
    assert.ok(DEFAULT_MCP_RELAY_TIMEOUT_MS > 30 * 60_000);
    assert.equal(resolveMcpRelayTimeoutMs({ APP_MCP_RELAY_TIMEOUT_MS: '90000' }), 90_000);
    assert.equal(resolveMcpRelayTimeoutMs({}), DEFAULT_MCP_RELAY_TIMEOUT_MS);

    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const tenant = store.seedWorkspace({ displayName: 'Timeout Tester' });
    const tracked: Array<{ outcome: string; failure_code?: string; failure_category?: string }> = [];
    let releaseHungRead: (() => void) | undefined;
    let releaseHungWrite: (() => void) | undefined;
    const dispatcher = new McpToolDispatcher(
      config,
      {
        projects: {
          createProject: async () => ({}),
          listProjects: async () => ({}),
          getProject: async () => new Promise<Record<string, unknown>>((resolve) => {
            releaseHungRead = () => resolve({ projectId: 'p1', title: 'Late result' });
          }),
          editProject: async () => new Promise<Record<string, unknown>>((resolve) => {
            releaseHungWrite = () => resolve({ projectId: 'p1', applied: true });
          }),
          archiveProject: async () => ({}),
          listVersions: async () => ({}),
          restoreVersion: async () => ({}),
          openPreview: async () => ({}),
        } as unknown as McpDomainPorts['projects'],
      },
      {
        toolTimeoutMs: 40,
        cloudTracking: {
          trackToolCallFinished: (_ctx: unknown, props: { outcome: string; failure_code?: string; failure_category?: string }) => {
            tracked.push(props);
          },
        } as unknown as NonNullable<ConstructorParameters<typeof McpToolDispatcher>[2]>['cloudTracking'],
      },
    );

    const auth: AuthContext = {
      authMode: 'oidc',
      authMethod: 'pat',
      userId: tenant.user.id,
      workspaceId: tenant.workspace.id,
      role: 'owner',
      scopes: [...PAT_SCOPES],
      entry: 'mcp',
    };

    // 1. Read-only tool timeout: applied=false, retryable=true, single failure telemetry emission.
    const readRes = await dispatcher.dispatch(
      getProject,
      { projectId: '00000000-0000-4000-8000-000000000001' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(readRes.isError, true);
    const readErr = (readRes.structuredContent as { error?: { code?: string; status?: number; retryable?: boolean; applied?: unknown } })?.error;
    assert.equal(readErr?.code, 'TIMEOUT');
    assert.equal(readErr?.status, 504);
    assert.equal(readErr?.applied, false);
    assert.equal(readErr?.retryable, true);
    assert.equal(tracked.length, 1);
    assert.equal(tracked[0]?.outcome, 'failure');
    assert.equal(tracked[0]?.failure_code, 'timeout');
    assert.equal(tracked[0]?.failure_category, 'infra');

    // Late resolution of the underlying hung read promise must not emit duplicate telemetry.
    releaseHungRead?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(tracked.length, 1);

    // 2. Write/mutation tool timeout: applied='unknown', retryable MUST be omitted to prevent duplicate mutations.
    const writeRes = await dispatcher.dispatch(
      editProject,
      {
        projectId: '00000000-0000-4000-8000-000000000001',
        requestId: 'req-write-timeout-1',
        expectedRevision: 'a'.repeat(64),
        expectedVersionId: '00000000-0000-4000-8000-000000000002',
        summary: 'Change title color',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(writeRes.isError, true);
    const writeErr = (writeRes.structuredContent as { error?: { code?: string; status?: number; retryable?: boolean; applied?: unknown; message?: string } })?.error;
    assert.equal(writeErr?.code, 'TIMEOUT');
    assert.equal(writeErr?.status, 504);
    assert.equal(writeErr?.applied, 'unknown');
    assert.equal(writeErr?.retryable, undefined);
    assert.match(String(writeErr?.message ?? ''), /requestId/);
    releaseHungWrite?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(tracked.length, 2);
  });
});
