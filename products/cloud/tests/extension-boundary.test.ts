import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { callTool, rpc, tools } from '../mcp.ts';
import { WorkspaceStore } from '../workspace.ts';

test('default production preserves legacy calls while template reuse and video-to-template stay distinct routes inside openmotion-video', async () => {
  const sections = ['start', 'intake', 'templates', 'production', 'verification'];
  const prevKernel = process.env.OPENDESIGN_MCP_KERNEL;
  const defaultInitial = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.match(defaultInitial.result.instructions, /opendesign:\/\/workflow\/<domain>\/start/);
  process.env.OPENDESIGN_MCP_KERNEL = 'legacy';
  let initial: any;
  try {
    initial = await rpc({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} });
  } finally {
    if (prevKernel === undefined) delete process.env.OPENDESIGN_MCP_KERNEL;
    else process.env.OPENDESIGN_MCP_KERNEL = prevKernel;
  }
  assert.match(initial.result.instructions, /motion:\/\/workflow\/production\/start/);
  assert.ok(initial.result.instructions.includes('openmotion-video'));
  assert.ok(initial.result.instructions.includes('video-to-template'));
  assert.ok(initial.result.instructions.includes('template-to-video'));
  assert.match(initial.result.instructions, /production is not a prerequisite/);
  for (const section of sections) {
    const value = await callTool('openmotion_get_workflow', { section });
    assert.equal(value.workflow, 'production');
    for (const legacySection of sections) assert.ok(value.sections.includes(legacySection), `Missing legacy section: ${legacySection}`);
    assert.ok(value.path.includes('/skills/openmotion-video/'));
    assert.equal(value.content, await readFile(value.path, 'utf8'));
  }
  const start = await callTool('openmotion_get_workflow');
  assert.equal(start.section, 'start');
  assert.ok(start.path.endsWith('/openmotion-video/workflows/production.md'));
  const video = await callTool('openmotion_get_workflow', { workflow: 'video' });
  assert.equal(video.documentId, 'skills/openmotion-video/SKILL.md');
  assert.equal(video.status, 'ready');
  const template = await callTool('openmotion_get_workflow', { workflow: 'template' });
  assert.equal(template.documentId, 'skills/openmotion-video/workflows/template-to-video.md');
  assert.equal(template.status, 'ready');
  const manufacturing = await callTool('openmotion_get_workflow', { workflow: 'video-to-template' });
  assert.equal(manufacturing.documentId, 'skills/openmotion-video/workflows/video-to-template.md');
  assert.equal(manufacturing.status, 'ready');
  const recreate = await callTool('openmotion_get_workflow', { workflow: 'recreate' });
  assert.equal(recreate.documentId, 'skills/openmotion-video/workflows/recreate.md');
  assert.equal(recreate.status, 'ready');
  await assert.rejects(readFile(new URL('../skills/motion-template/SKILL.md', import.meta.url)), /ENOENT/);
  assert.ok(!tools.some(tool => tool.name === 'openmotion_save_template'));
  assert.ok(tools.some(tool => tool.name === 'openmotion_compare_video'));
});

test('existing private template files remain readable without altering team catalog results', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-extension-boundary-'));
  try {
    const store = new WorkspaceStore(directory);
    const before = await callTool('openmotion_list_templates', { category: 'all', limit: 60 }, store);
    const id = 'previous-private-template';
    const filename = path.join(directory, 'templates', id, 'template.json');
    await mkdir(path.dirname(filename), { recursive: true });
    const contents = JSON.stringify({ id, title: 'Old private template', canvas: { width: 1920, height: 1080, duration: 10 } });
    await writeFile(filename, contents);
    const after = await callTool('openmotion_list_templates', { category: 'all', limit: 60 }, store);
    assert.deepEqual(after, before);
    const searched = await callTool('openmotion_list_templates', { query: id }, store);
    assert.equal(searched.templates.length, 0);
    await assert.rejects(callTool('openmotion_get_template', { templateId: id }, store), /模板不存在/);
    assert.equal(await readFile(filename, 'utf8'), contents);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
