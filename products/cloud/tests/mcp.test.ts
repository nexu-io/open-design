import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fixture } from './fixtures.ts';

test('actual MCP stdio defaults to Kernel v2 and preserves legacy phase-one tools under OPENDESIGN_MCP_KERNEL=legacy', () => fixture(async store => {
  const before = await store.get();
  const v2Messages = [
    { id: 1, method: 'initialize' }, { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'openmotion_write_files', arguments: { expectedRevision: before.revision, files: [{ path: 'notes.md', content: 'hidden' }] } } },
    { id: 4, method: 'tools/call', params: { name: 'opendesign_file_write', arguments: {} } },
  ];
  const cleanEnv = { ...process.env, APP_DATA_DIR: store.directory };
  delete cleanEnv.OPENDESIGN_MCP_KERNEL;
  const v2Child = spawnSync(process.execPath, ['--experimental-strip-types', 'mcp.ts'], { input: v2Messages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n', encoding: 'utf8', env: cleanEnv, timeout: 10_000 });
  assert.equal(v2Child.status, 0, v2Child.stderr);
  const v2Responses = v2Child.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(v2Responses[0].result.serverInfo.name, 'opendesign');
  assert.equal(v2Responses[0].result.serverInfo.title, 'OpenDesign');
  const icons = v2Responses[0].result.serverInfo.icons;
  assert.deepEqual(icons.map((icon: any) => icon.theme), ['light', 'dark']);
  for (const icon of icons) {
    assert.equal(icon.mimeType, 'image/svg+xml');
    assert.deepEqual(icon.sizes, ['any']);
    const filename = `../docs/readme/opendesign-symbol${icon.theme === 'dark' ? '-dark' : ''}.svg`;
    assert.equal(icon.src, 'data:image/svg+xml;base64,' + readFileSync(new URL(filename, import.meta.url)).toString('base64'));
  }
  assert.equal(v2Responses[1].result.tools.length, 15);
  assert.ok(v2Responses[1].result.tools.every((tool: any) => tool.title.startsWith('OpenDesign · ')));
  assert.ok(v2Responses[1].result.tools.every((tool: any) => tool.name.startsWith('opendesign_')));
  assert.match(v2Responses[2].result.content[0].text, /MCP_TOOL_NOT_EXPOSED/);
  assert.match(v2Responses[3].result.content[0].text, /INVALID_ARGUMENT/);
  assert.deepEqual(await store.get(), before);

  const legacyMessages = [
    { id: 1, method: 'initialize' }, { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'openmotion_write_files', arguments: { expectedRevision: before.revision, files: [{ path: 'notes.md', content: 'hidden' }] } } },
    { id: 4, method: 'tools/call', params: { name: 'openmotion_edit_project', arguments: {} } },
  ];
  const child = spawnSync(process.execPath, ['--experimental-strip-types', 'mcp.ts'], { input: legacyMessages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n', encoding: 'utf8', env: { ...cleanEnv, OPENDESIGN_MCP_KERNEL: 'legacy' }, timeout: 10_000 });
  assert.equal(child.status, 0, child.stderr);
  const responses = child.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(responses[0].result.serverInfo.name, 'openmotion');
  assert.equal(responses[0].result.serverInfo.title, 'OpenMotion');
  assert.ok(responses[1].result.tools.every((tool: any) => tool.title.startsWith('OpenMotion · ')));
  assert.ok(responses[1].result.tools.every((tool: any) => tool.name.startsWith('openmotion_')));
  assert.match(responses[2].result.content[0].text, /MCP_TOOL_NOT_EXPOSED/);
  assert.match(responses[3].result.content[0].text, /INVALID_ARGUMENT/);
  assert.deepEqual(await store.get(), before);
}));

test('MCP branding retains compatibility with protocol revisions before icon support', () => fixture(async store => {
  const { rpc } = await import('../mcp.ts');
  for (const protocolVersion of ['2024-11-05', '2025-03-26', '2025-06-18']) {
    const response: any = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } }, store);
    assert.equal(response.result.protocolVersion, protocolVersion);
    assert.equal(response.result.serverInfo.icons, undefined);
  }
}));

test('workflow sections are read-only and expose native production instructions', () => fixture(async store => {
  const { callTool } = await import('../mcp.ts');
  const before = await store.get();
  for (const section of ['start', 'intake', 'templates', 'production', 'verification']) {
    const result = await callTool('openmotion_get_workflow', { section }, store) as any;
    assert.equal(result.section, section); assert.ok(result.content.length > 100);
  }
  await assert.rejects(callTool('openmotion_get_workflow', { section: '../secrets' }, store), /Unknown workflow section/);
  assert.deepEqual(await store.get(), before);
}));
