import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv';
import { PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { InMemoryMcpSessionStore, McpStreamableHttpHandler, McpToolDispatcher } from '../../src/mcp/index.ts';
import { makeConfig } from './mcp-pilot-turn.fixture.ts';

function hostedRpc(htmlAgent = false) {
  const config = makeConfig();
  const auth: AuthContext = {
    workspaceId: randomUUID(), userId: randomUUID(), role: 'editor', entry: 'mcp',
    authMode: 'oidc', authMethod: 'oauth_bearer', scopes: PAT_SCOPES,
  };
  class DiscoveryDispatcher extends McpToolDispatcher {
    override get supportsHtmlAgent() { return htmlAgent; }
  }
  const handler = new McpStreamableHttpHandler({
    config, sessionStore: new InMemoryMcpSessionStore(), dispatcher: new DiscoveryDispatcher(config, {}),
  });
  return async (method: string, params = {}, scopes = auth.scopes) => {
    const response = await handler.handle(new Request(config.APP_PUBLIC_ORIGIN + '/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }), { ...auth, scopes });
    assert.equal(response.status, 200);
    return (await response.json()).result;
  };
}

test('hosted initialize and tool descriptions fit Claude Code for every scope and HTML combination', async () => {
  for (const htmlAgent of [false, true]) {
    const rpc = hostedRpc(htmlAgent);
    for (let mask = 0; mask < 2 ** PAT_SCOPES.length; mask++) {
      const scopes = PAT_SCOPES.filter((_, index) => mask & (1 << index));
      const { instructions } = await rpc('initialize', {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
      }, scopes);
      const { tools } = await rpc('tools/list', {}, scopes);
      assert.ok(instructions.length <= 4000, `${scopes} html=${htmlAgent}: ${instructions.length}`);
      const names = new Set(tools.map(({ name }: { name: string }) => name));
      assert.equal(instructions.includes('get_balance_and_plans'), names.has('get_balance_and_plans'));
      assert.equal(instructions.includes('action=estimate'), names.has('openmotion_media_use'));
      assert.equal(instructions.includes('stopBatch'), names.has('openmotion_assets_use'));
      assert.equal(instructions.includes('opendesign_present'), names.has('opendesign_present'));
      assert.equal(instructions.includes('opendesign_publish'), names.has('opendesign_publish'));
      assert.equal(instructions.includes('structuredContent.error'), names.size > 0);
      if (scopes.length === PAT_SCOPES.length) {
        assert.equal(names.has('opendesign_publish'), htmlAgent);
        assert.match(instructions, /explicit user approval/);
        assert.match(instructions, /approvalUrl.*approvalId/);
      }
      // https://code.claude.com/docs/en/mcp#for-mcp-server-authors (upfront tools)
      for (const { name, description } of tools) {
        assert.ok(description.length <= 4096, `${name}: ${description.length}`);
      }
    }
  }
});

test('hosted tools/list returns plain object schemas for every scope combination', async () => {
  const rpc = hostedRpc();
  const incompatible = new Set<string>();
  for (let mask = 0; mask < 2 ** PAT_SCOPES.length; mask++) {
    const scopes = PAT_SCOPES.filter((_, index) => mask & (1 << index));
    const { tools } = await rpc('tools/list', {}, scopes);
    if (scopes.length === PAT_SCOPES.length) assert.equal(tools.length, 12);
    for (const { name, inputSchema } of tools) {
      assert.equal(inputSchema.type, 'object', name);
      for (const key of ['oneOf', 'anyOf', 'allOf']) {
        if (key in inputSchema) incompatible.add(name + '.' + key);
      }
    }
  }
  assert.deepEqual([...incompatible], []);
});

const id = 'a1234567-2222-4333-8444-555555555555';
const generation = { model: 'mock-image-1', modality: 'image', prompt: 'A flower' };
const project = { studio: 'game', projectId: 'game-1' };
const edit = { ...project, requestId: 'edit', expectedVersionId: 'v1' };
const share = { ...project, target: 'share' };
const catalog = { kind: 'templates', studio: 'motion', category: 'social-viral' };
// Each example contains only required fields so each omission must fail on tools/call.
const examples: Record<string, Record<string, Record<string, unknown>>> = {
  openmotion_media_use: {
    inspect: {}, reference: {}, models: {}, estimate: generation,
  },
  openmotion_assets_use: {
    generate: { ...generation, requestId: 'generate' }, jobs: {}, status: { jobId: id }, get: { assetId: id },
    read: { assetId: id, versionId: id }, cancel: { jobId: id },
    retry_save: { jobId: id, requestId: 'retry' }, resume: { jobId: id, requestId: 'resume' },
    prepare_upload: { requestId: 'upload', filename: 'a.png', mimeType: 'image/png', sizeBytes: 100, sha256: 'a'.repeat(64) },
    confirm_upload: { requestId: 'upload', uploadId: id }, abort_upload: { requestId: 'upload', uploadId: id },
  },
  opendesign_project_read: { list: { studio: 'tv' }, get: project },
  opendesign_project_write: {
    create: { studio: 'design', title: 'Demo', requestId: 'create' },
    update_meta: { studio: 'tv', projectId: 'tv-1' },
  },
  opendesign_file_read: { list: project, read: { ...project, path: 'index.html' } },
  opendesign_file_write: {
    write: { ...edit, files: [{ path: 'index.html', content: 'Hello' }] },
    import_asset: { ...edit, studio: 'design', assetId: id, versionId: id },
  },
  opendesign_present: { publish: { ...share, versionId: 'v1' }, status: share, stop: share, resume: share },
  opendesign_catalog: { list: catalog, search: catalog, get: { ...catalog, id: 'garden' } },
};

test('hosted discovery accepts every action while tools/call rejects unknown and missing fields', async () => {
  const rpc = hostedRpc();
  const { tools } = await rpc('tools/list');
  const validator = new AjvJsonSchemaValidator();
  for (const [name, actions] of Object.entries(examples)) {
    const { inputSchema } = tools.find((tool: { name: string }) => tool.name === name);
    const validate = validator.getValidator(inputSchema);
    assert.deepEqual(new Set(inputSchema.properties.action.enum), new Set(Object.keys(actions)), name);
    for (const [action, fields] of Object.entries(actions)) {
      const args = { action, ...fields };
      assert.ok(validate(args).valid, name + '.' + action);
      assert.ok(inputSchema.properties.action.description.includes(action), name + '.' + action);
      const invalid: Record<string, unknown>[] = [{ ...args, unknownKey: true }];
      for (const key of Object.keys(args)) invalid.push({ ...args, [key]: undefined });
      for (const input of invalid) {
        const result = await rpc('tools/call', { name, arguments: input });
        assert.equal(result.structuredContent.error.code, 'INVALID_ARGUMENT', name + '.' + action);
      }
    }
  }
});

test('hosted action descriptions retain studio restrictions and closed field lists', async () => {
  const rpc = hostedRpc();
  const { tools } = await rpc('tools/list');
  const description = (name: string) => tools.find((tool: { name: string }) => tool.name === name).inputSchema.properties.action.description;
  assert.match(description('opendesign_file_write'), /write .*studio=design.*requires files.*optional fields are action/i);
  assert.match(description('opendesign_project_read'), /list .*studio=tv.*limit, cursor/);
  assert.match(description('openmotion_media_use'), /estimate requires model, modality, prompt.*references/);
  assert.match(description('openmotion_assets_use'), /prepare_upload requires requestId, filename, mimeType, sizeBytes, sha256/);
  for (const [name, args] of [
    ['openmotion_media_use', { action: 'models', prompt: 'A flower' }],
    ['openmotion_media_use', { action: 'estimate', ...generation, provider: 'opendesign' }],
    ['openmotion_assets_use', { action: 'abort_upload', uploadId: id, requestId: 'abort', filename: 'a.png' }],
    ['opendesign_project_read', { action: 'list', studio: 'game', limit: 1 }],
    ['opendesign_catalog', { action: 'list', ...catalog, id: 'garden' }],
  ]) {
    const result = await rpc('tools/call', { name, arguments: args });
    assert.equal(result.structuredContent.error.code, 'INVALID_ARGUMENT', JSON.stringify(args));
  }
});
