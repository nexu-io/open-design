import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createToolRegistry } from '../shared/mcp-registry.ts';
import { tools, publicTools, rpc, mcpRegistry } from '../mcp.ts';
import { fixture } from './fixtures.ts';
import { workflowEntryGuide, packagedSkills } from '../shared/workflow.ts';
import { templateDiscoveryGuide, skillDiscoveryGuide } from '../shared/workflow-entry.js';
import { OPENDESIGN_KERNEL_TOOLS, kernelInstructions } from '../shared/opendesign-kernel-tools.ts';
import { createMcpClientState } from '../shared/mcp-template-recommendations.ts';

const phase1 = JSON.parse(readFileSync(new URL('../shared/mcp-profiles.json', import.meta.url), 'utf8')).phase1;
const target: string[] = phase1.tools;

test('MCP-only discovery connects template recommendations to a project-free host presentation', () => fixture(async store => {
  const before = await store.get();
  const initialized: any = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, store, undefined, undefined, undefined, { kernelMode: 'legacy' });
  const listed: any = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, store, undefined, undefined, undefined, { kernelMode: 'legacy' });
  // This policy must be discoverable before any optional Skill/resource is read.
  for (const guidance of [initialized.result.instructions,
    listed.result.tools.find((tool: any) => tool.name === 'openmotion_list_templates').description]) {
    assert.match(guidance, /browse, compare or recommend/);
    assert.match(guidance, /target=templates/);
    assert.match(guidance, /same turn/);
    assert.match(guidance, /text-only/);
    assert.match(guidance, /does not authorize project creation/);
  }
  assert.deepEqual(await store.get(), before);
}));

test('phase-one target is explicit, unique, and distinct from the legacy implementation list', () => {
  assert.deepEqual(publicTools.map(tool => tool.name), target);
  assert.deepEqual(mcpRegistry('legacy').tools.map(tool => tool.name), tools.map(tool => tool.name));
  assert.throws(() => createToolRegistry(tools, 'unknown'), /Unknown MCP release profile/);
  assert.throws(() => createToolRegistry([...tools, tools[0]], 'legacy'), /Duplicate MCP implementation/);
  assert.throws(() => createToolRegistry(tools, 'phase1'), /MCP_PROFILE_INCOMPLETE.*openmotion_list_versions/);
});

test('one registry governs discovery and rejects hidden calls before the existing handler', () => fixture(async store => {
  // These definitions exercise the protocol gate, not phase-one business acceptance.
  const registry = createToolRegistry(target.map(name => ({ ...tools[0], name })), 'phase1');
  const list: any = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, store, registry, undefined, undefined, { kernelMode: 'legacy' });
  assert.deepEqual(list.result.tools.map((tool: any) => tool.name), target);
  const initial = await store.get();
  const call: any = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
    name: 'openmotion_write_files', arguments: { expectedRevision: initial.revision, files: [{ path: 'notes.md', content: 'must not persist' }] },
  } }, store, registry, undefined, undefined, { kernelMode: 'legacy' });
  assert.equal(call.result.isError, true);
  assert.match(call.result.content[0].text, /MCP_TOOL_NOT_EXPOSED/);
  assert.deepEqual(await store.get(), initial);
  assert.equal(existsSync(path.join(store.projectDirectory, 'notes.md')), false);
  const initialized: any = await rpc({ jsonrpc: '2.0', id: 3, method: 'initialize' }, store, registry, undefined, undefined, { kernelMode: 'legacy' });
  assert.equal(initialized.result.instructions, workflowEntryGuide + ' ' + templateDiscoveryGuide + ' ' + skillDiscoveryGuide + ' ' + phase1.instructions);
  assert.ok(!initialized.result.instructions.includes('openmotion_get_workflow'));
}));

test('a missing implementation cannot produce a partial public registry', () => {
  assert.throws(() => createToolRegistry(publicTools.filter(tool => tool.name !== 'openmotion_create_project'), 'phase1'), /MCP_PROFILE_INCOMPLETE.*openmotion_create_project/);
  assert.deepEqual(mcpRegistry('phase1').tools.map(tool => tool.name), target);
});

test('packaged Skills reference only publicly callable Tool names', () => {
  for (const skill of packagedSkills) {
    const root = new URL('../skills/' + skill + '/', import.meta.url);
    for (const filename of readdirSync(root, { recursive: true }) as string[]) {
      if (!filename.endsWith('.md')) continue;
      const document = readFileSync(new URL(filename, root), 'utf8');
      for (const match of document.matchAll(/\b(?:openmotion|motion|design)_[a-z_]+\b/g)) {
        assert.ok([...target, 'openmotion_show_video'].includes(match[0]), `${skill}/${filename} calls hidden ${match[0]}`);
      }
    }
  }
});

test('opendesign profile exposes Kernel v2 tools, instructions, MCP App extensions and legacy escape hatch', () => fixture(async store => {
  const registry = mcpRegistry('opendesign');
  assert.equal(registry.profile, 'opendesign');
  assert.deepEqual(registry.tools.map(tool => tool.name), OPENDESIGN_KERNEL_TOOLS.map(tool => tool.name));
  assert.equal(registry.instructions, kernelInstructions());

  const clientState = createMcpClientState();
  const initialized: any = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
    },
  }, store, registry, undefined, clientState);
  assert.equal(initialized.result.serverInfo.name, 'opendesign');
  assert.equal(initialized.result.instructions, kernelInstructions());
  assert.deepEqual(initialized.result.capabilities, { tools: {}, resources: {} });

  const listed: any = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, store, registry, undefined, clientState);
  const listedNames = listed.result.tools.map((tool: any) => tool.name);
  for (const name of [...OPENDESIGN_KERNEL_TOOLS.map(tool => tool.name), 'opendesign_show_templates', 'opendesign_show_video']) {
    assert.ok(listedNames.includes(name), `missing v2 tool ${name}`);
  }

  const resources: any = await rpc({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, store, registry, undefined, clientState);
  assert.ok(resources.result.resources.some((item: any) => item.uri === 'opendesign://workflow/game/start'));

  const legacyInit: any = await rpc({ jsonrpc: '2.0', id: 4, method: 'initialize' }, store, registry, undefined, undefined, { kernelMode: 'legacy' });
  assert.equal(legacyInit.result.serverInfo.name, 'openmotion');
  const legacyList: any = await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/list' }, store, registry, undefined, undefined, { kernelMode: 'legacy' });
  assert.deepEqual(legacyList.result.tools.map((tool: any) => tool.name), target);
}));
