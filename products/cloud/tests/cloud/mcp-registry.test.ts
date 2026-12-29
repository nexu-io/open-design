import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cloudMcpLocalMigrationInstructions,
  cloudMcpPostAuthorizationInstructions,
} from '../../shared/integration.ts';
import { workflowEntryGuide } from '../../shared/workflow.ts';
import { templateDiscoveryGuide, skillDiscoveryGuide } from '../../shared/workflow-entry.js';
import { parseConfig } from '../../src/infra/config.ts';
import {
  InMemoryMcpSessionStore,
  McpStreamableHttpHandler,
  McpToolDispatcher,
} from '../../src/mcp/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { PAT_SCOPES } from '../../src/contracts/auth.ts';

const cloudProfile = JSON.parse(readFileSync(new URL('../../shared/mcp-profiles.json', import.meta.url), 'utf8'))['phase1-cloud'];

function makeTestMcp() {
  const config = parseConfig({
    APP_PRODUCT: 'openmotion',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
  });
  const auth: AuthContext = {
    workspaceId: config.DEV_WORKSPACE_ID,
    userId: config.DEV_USER_ID,
    role: 'owner',
    scopes: [...PAT_SCOPES],
    authMode: 'dev',
    authMethod: 'dev_bypass',
  };
  const handler = new McpStreamableHttpHandler({
    config,
    dispatcher: new McpToolDispatcher(config, {}),
    sessionStore: new InMemoryMcpSessionStore(),
  });
  const post = async (body: unknown, sessionId?: string) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Host: '127.0.0.1:4173',
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    const res = await handler.handle(
      new Request('http://127.0.0.1:4173/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
      auth,
    );
    return { status: res.status, sessionId: res.headers.get('mcp-session-id'), json: await res.json() as any };
  };
  return { post, config };
}

test('MCP-only discovery connects template recommendations to a project-free host presentation', async () => {
  const { post } = makeTestMcp();
  const initialized = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
  });
  assert.equal(initialized.status, 200);
  assert.match(initialized.json.result.instructions, /motion:\/\/workflow\/production\/start/);
  assert.ok(initialized.json.result.instructions.includes('video-to-template'));
  assert.ok(initialized.json.result.instructions.includes('template-to-video'));
  assert.match(initialized.json.result.instructions, /production is not a prerequisite/);
  const listed = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, initialized.sessionId ?? undefined);
  assert.equal(listed.status, 200);
  for (const guidance of [
    initialized.json.result.instructions,
    listed.json.result.tools.find((tool: any) => tool.name === 'openmotion_list_templates').description,
  ]) {
    assert.match(guidance, /browse, compare or recommend/);
    assert.match(guidance, /target=templates/);
    assert.match(guidance, /same turn/);
    assert.match(guidance, /text-only/);
    assert.match(guidance, /does not authorize project creation/);
  }
});

test('one registry governs discovery and rejects hidden calls before domain handlers', async () => {
  const { post, config } = makeTestMcp();
  const initialized = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
  });
  const sid = initialized.sessionId ?? undefined;
  const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, sid);
  assert.equal(cloudProfile.tools.length, 23);
  assert.deepEqual(list.json.result.tools.map((tool: any) => tool.name), [
    ...cloudProfile.tools,
    'get_balance_and_plans',
    'create_topup_checkout',
  ]);
  const community = await post({
    jsonrpc: '2.0', id: 8, method: 'tools/call',
    params: { name: 'openmotion_game_community', arguments: { limit: 1 } },
  }, sid);
  assert.equal(community.json.result.structuredContent.items.length, 1);
  assert.ok(community.json.result.structuredContent.items[0].sourceUrl.startsWith('https://'));


  const call = await post(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'openmotion_write_files',
        arguments: { files: [{ path: 'notes.md', content: 'must not persist' }] },
      },
    },
    sid,
  );
  assert.equal(call.json.result.isError, true);
  assert.match(call.json.result.content[0].text, /MCP_TOOL_NOT_EXPOSED/);
  assert.equal(
    initialized.json.result.instructions,
    workflowEntryGuide
      + ' '
      + templateDiscoveryGuide
      + ' '
      + skillDiscoveryGuide
      + ' '
      + cloudProfile.instructions
      + `\n\nConnected cloud server origin: ${config.APP_PUBLIC_ORIGIN} (workspace: ${config.DEV_WORKSPACE_ID}, auth: dev).`
      + '\n\n' + cloudMcpLocalMigrationInstructions(config.APP_PUBLIC_ORIGIN)
      + '\n\n' + cloudMcpPostAuthorizationInstructions(config.APP_PUBLIC_ORIGIN),
  );
  assert.ok(!initialized.json.result.instructions.includes('openmotion_get_workflow'));

  const getProjectTool = list.json.result.tools.find((tool: any) => tool.name === 'openmotion_get_project');
  assert.match(getProjectTool.description, new RegExp(`${config.APP_PUBLIC_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/mcp`));
  assert.match(getProjectTool.description, /legacy local stdio OpenMotion MCP server or local plugin/i);
  assert.match(getProjectTool.description, new RegExp(`${config.APP_PUBLIC_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/install\\.md`));

  const listVersionsTool = list.json.result.tools.find((tool: any) => tool.name === 'openmotion_list_versions');
  assert.doesNotMatch(listVersionsTool.description, /legacy local stdio OpenMotion MCP/i);
});
