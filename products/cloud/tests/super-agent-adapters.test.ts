import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Phase1Service } from '../phase1.ts';
import { pluginRoot } from '../hyperframes.ts';
import {
  buildUnifiedDiffPreview,
  classifySuperAgentTool,
  countUnifiedDiffStats,
  detectIntentFromPrompt,
  generateSuperAgentTitle,
  inferSuperAgentIntent,
  isGreetingOrSmallTalkPrompt,
  modeToSuperAgentIntent,
  normalizeOpenMotionToolName,
  resolveArtifactChatIntent,
  resolveSuperAgentTurnTrack,
  resolveTurnChatIntent,
  resolveTurnContextClarification,
  superAgentChatPresentation,
  superAgentIntentMeta,
} from '../shared/super-agent.ts';
import { SuperAgentConversations, extractActionCardFromTool } from '../gateway/super-agent.ts';
import { resolveAcpModelAndEffort, runAcpAdapter, runAgyPrintStreamAdapter, type ProviderAdapterCallbacks } from '../gateway/super-agent-adapters.ts';
import { AgentConnectionClosedError, AssetAgentRpc, classifyAgentCloseError } from '../gateway/asset-chat.ts';
import { apply as installDeepSeekToolArgumentRecovery } from '../gateway/dsh-tool-argument-recovery.mjs';
import { superAgentError, superAgentErrorAttribution } from '../tracking/tool-fields.ts';
import { agentSupportsOpenMotionTools, localAgents } from '../shared/local-agents.ts';
import { fixture } from './fixtures.ts';

test('DeepSeek recovers a malformed tool-call model step once per turn and leaves other failures alone', () => {
  type RequestFailure = {
    agent: { session: object };
    turn: number;
    failure: { code: string; message: string };
    signal: AbortSignal;
  };
  let onError!: (request: RequestFailure, next: () => undefined) => { kind: string } | undefined;
  installDeepSeekToolArgumentRecovery({
    on(event: string, listener: typeof onError) {
      assert.equal(event, 'agent/request-error');
      onError = listener;
    },
  });
  const request = {
    agent: { session: {} },
    turn: 1,
    signal: new AbortController().signal,
    failure: { code: 'MALFORMED_RESPONSE', message: 'DeepSeek Messages stream: tool input is invalid JSON' },
  };
  const next = () => undefined;
  assert.equal(onError({ ...request, signal: AbortSignal.abort() }, next), undefined);
  assert.equal(onError({ ...request, failure: { ...request.failure, code: 'MISSING_CREDENTIAL' } }, next), undefined);
  assert.equal(onError({ ...request, failure: { ...request.failure, message: 'DeepSeek Messages stream: invalid block index' } }, next), undefined);
  assert.deepEqual(onError(request, next), { kind: 'retry' });
  assert.equal(onError(request, next), undefined);
  assert.deepEqual(onError({
    ...request,
    turn: 2,
    failure: { ...request.failure, message: 'Tool call "read_file": Expected property name in JSON at position 1 (line 1 column 2)' },
  }, next), { kind: 'retry' });
});

function fakePhase1(store: any) {
  return new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
}

test('classifySuperAgentTool and unified diff helpers normalize Codex, Claude, Antigravity, and ACP tools', () => {
  const diff = buildUnifiedDiffPreview('const a = 1;\nconst b = 2;\n', 'const a = 1;\nconst b = 3;\nconst c = 4;\n');
  assert.equal(diff.addedLines, 2);
  assert.equal(diff.removedLines, 1);
  assert.match(diff.diffPreview, /\+const c = 4;/);
  assert.deepEqual(countUnifiedDiffStats('--- a\n+++ b\n@@ -1,1 +1,2 @@\n-old\n+new1\n+new2\n'), {
    addedLines: 2,
    removedLines: 1,
  });

  const cmd = classifySuperAgentTool('Bash', { command: 'npm test', description: 'Run unit tests' });
  assert.equal(cmd.category, 'command');
  assert.equal(cmd.command, 'npm test');
  assert.equal(cmd.label, 'Run unit tests');

  const writeOp = classifySuperAgentTool('write_to_file', { TargetFile: '/tmp/notes.md', CodeContent: 'line1\nline2' });
  assert.equal(writeOp.category, 'file_write');
  assert.equal(writeOp.label, 'Created notes.md');
  assert.equal(writeOp.fileOp?.action, 'create');
  assert.equal(writeOp.fileOp?.addedLines, 2);

  const editOp = classifySuperAgentTool('Edit', { file_path: '/tmp/app.ts', old_string: 'x = 1', new_string: 'x = 2\ny = 3' });
  assert.equal(editOp.category, 'file_edit');
  assert.equal(editOp.label, 'Edited app.ts');
  assert.equal(editOp.fileOp?.addedLines, 2);
  assert.equal(editOp.fileOp?.removedLines, 1);

  const acpDiff = classifySuperAgentTool('replace_file_content', {}, {
    kind: 'edit',
    title: 'Updated card CSS',
    diffs: [{ path: 'card.css', oldText: '.a { color: red; }', newText: '.a { color: blue; }\n.b { gap: 4px; }' }],
  });
  assert.equal(acpDiff.category, 'file_edit');
  assert.equal(acpDiff.files?.[0]?.path, 'card.css');
  assert.equal(acpDiff.files?.[0]?.addedLines, 2);
  assert.equal(acpDiff.files?.[0]?.removedLines, 1);

  const mcp = classifySuperAgentTool('mcp__openmotion__openmotion_design_project', { action: 'create', title: 'Landing' });
  assert.equal(mcp.category, 'mcp');
  assert.equal(mcp.label, 'Created HTML design project');

  const acpMcpSingle = classifySuperAgentTool('mcp_openmotion_openmotion_design_edit', { action: 'write', path: 'index.html', content: '<h1/>' });
  assert.equal(acpMcpSingle.category, 'file_edit');
  assert.equal(acpMcpSingle.label, 'Updated HTML/CSS/JS source');
  assert.equal(acpMcpSingle.summary, 'index.html');
});

test('normalizeOpenMotionToolName strips host MCP prefixes, including the OpenCode <server>_<tool> form', () => {
  assert.equal(normalizeOpenMotionToolName('mcp__openmotion__openmotion_open_preview'), 'openmotion_open_preview');
  assert.equal(normalizeOpenMotionToolName('mcp_openmotion_openmotion_open_preview'), 'openmotion_open_preview');
  // OpenCode names relay tools `${server}_${tool}`; the relay server is registered as `openmotion`.
  assert.equal(normalizeOpenMotionToolName('openmotion_openmotion_open_preview'), 'openmotion_open_preview');
  assert.equal(normalizeOpenMotionToolName('openmotion_openmotion_assets_use'), 'openmotion_assets_use');
  assert.equal(normalizeOpenMotionToolName('openmotion.openmotion_media_use'), 'openmotion_media_use');
  assert.equal(normalizeOpenMotionToolName('openmotion__openmotion_game_create'), 'openmotion_game_create');
  assert.equal(normalizeOpenMotionToolName('mcp__opengame__openmotion_game_get'), 'openmotion_game_get');
  assert.equal(normalizeOpenMotionToolName('opengame_openmotion_open_preview'), 'openmotion_open_preview');
  // Canonical and unrelated names stay untouched.
  assert.equal(normalizeOpenMotionToolName('openmotion_open_preview'), 'openmotion_open_preview');
  assert.equal(normalizeOpenMotionToolName('openmotion_game_set_status'), 'openmotion_game_set_status');
  assert.equal(normalizeOpenMotionToolName('bash'), 'bash');
  assert.equal(normalizeOpenMotionToolName('mcp__github__openmotion_x'), 'mcp__github__openmotion_x');

  // OpenCode-named gate calls must still produce the in-chat sign-in / upgrade cards.
  assert.equal(
    extractActionCardFromTool('openmotion_openmotion_open_preview', { target: 'providers', entry: 'agent_media_signed_out' }, { opened: true }, true)?.kind,
    'sign_in',
  );
  assert.equal(
    extractActionCardFromTool('openmotion_openmotion_open_preview', { target: 'providers', entry: 'agent_media_upgrade_free' }, { opened: true }, true)?.kind,
    'upgrade_free',
  );

  const openCodeMcp = classifySuperAgentTool('openmotion_openmotion_design_project', { action: 'create', title: 'Landing' });
  assert.equal(openCodeMcp.category, 'mcp');
  assert.equal(openCodeMcp.label, 'Created HTML design project');
});

test('agentSupportsOpenMotionTools marks Agents without an MCP tool channel', () => {
  const byId = (id: string) => localAgents.find(agent => agent.id === id)!;
  for (const id of ['codex', 'claude', 'openclaude', 'opencode', 'gemini', 'antigravity', 'vibe', 'amp']) {
    assert.equal(agentSupportsOpenMotionTools(byId(id)), true, id);
  }
  // Pi RPC mode has no MCP support; Aider runs through the plain CLI fallback.
  assert.equal(agentSupportsOpenMotionTools(byId('pi')), false);
  assert.equal(agentSupportsOpenMotionTools(byId('aider')), false);
  // Bridge payloads drop launch fields such as acpArgs; capability still follows the Agent ID.
  assert.equal(agentSupportsOpenMotionTools({ id: 'opencode' }), true);
  assert.equal(agentSupportsOpenMotionTools({ id: 'pi' }), false);
  assert.equal(agentSupportsOpenMotionTools({ id: 'custom-remote-agent' }), true);
});

test('runAcpAdapter reports OpenCode title-only relay tools under their canonical OpenMotion names', async () => {
  const scriptDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-opencode-acp-'));
  try {
    const acpBin = path.join(scriptDir, 'mock-opencode-acp.mjs');
    // Mirrors the session/update shape recorded from `opencode acp` 1.18.13: no `name`,
    // the tool id lives in `title`, arguments arrive on a later update, completion has neither.
    await writeFile(acpBin, `#!/usr/bin/env node
import readline from 'node:readline';
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const notif = update => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'oc-1', update } });
readline.createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'oc-1' } });
  else if (msg.method === 'session/prompt') {
    notif({ sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'openmotion_openmotion_open_preview', kind: 'other', rawInput: {}, status: 'pending' });
    notif({ sessionUpdate: 'tool_call_update', toolCallId: 'call-1', title: 'openmotion_openmotion_open_preview', kind: 'other', rawInput: { target: 'providers', entry: 'agent_media_signed_out' }, status: 'in_progress' });
    notif({ sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: 'completed', rawOutput: { output: '{"opened":true}' } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  } else if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, result: {} });
});
`, { mode: 0o755 });
    const started: string[] = [];
    const finished: { tool: string; args?: Record<string, unknown> }[] = [];
    const noop = () => {};
    await runAcpAdapter({
      agentDef: { ...localAgents.find(agent => agent.id === 'opencode')!, acpArgs: [] },
      bin: acpBin,
      cwd: scriptDir,
      prompt: 'make a pixel runner game',
      permissionMode: 'auto',
      mcpServers: [],
      signal: new AbortController().signal,
      callbacks: {
        onThreadId: noop, onStatus: noop, onReasoningDelta: noop, onReasoningComplete: noop,
        onMessageDelta: noop, onMessageComplete: noop, onToolUpdated: noop, onPlanUpdate: noop, onUsageUpdate: noop,
        onApprovalRequest: async () => true,
        onToolStarted: ev => { started.push(ev.tool); },
        onToolFinished: (ev, _raw, args) => { finished.push({ tool: ev.tool, args }); },
      },
    });
    assert.deepEqual(started, ['openmotion_open_preview']);
    assert.equal(finished.length, 1);
    assert.equal(finished[0].tool, 'openmotion_open_preview');
    assert.equal(finished[0].args?.target, 'providers');
    assert.equal(finished[0].args?.entry, 'agent_media_signed_out');
  } finally {
    await rm(scriptDir, { recursive: true, force: true });
  }
});

test('runAcpAdapter passes a readable DeepSeek recovery overlay and removes its directory afterwards', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-dsh-acp-fixture-'));
  try {
    const cli = path.join(dir, 'mock-dsh.mjs');
    await writeFile(cli, `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import readline from 'node:readline';
const argv = process.argv.slice(2);
const index = argv.indexOf('--patch');
const patch = index === -1 ? null : JSON.parse(readFileSync(argv[index + 1], 'utf8'));
appendFileSync('launch.jsonl', JSON.stringify({ argv, patch }) + '\\n');
const results = {
  initialize: { protocolVersion: 1, agentCapabilities: {} },
  'session/new': { sessionId: 'dsh-fixture' },
  'session/prompt': { stopReason: 'end_turn' },
};
for await (const line of readline.createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: results[msg.method] ?? {} }));
}
`, { mode: 0o755 });
    const bin = process.platform === 'win32' ? path.join(dir, 'dsh.cmd') : cli;
    if (process.platform === 'win32') {
      await writeFile(bin, `@"${process.execPath}" "%~dp0mock-dsh.mjs" %*\r\n`);
    }
    const noop = () => {};
    await runAcpAdapter({
      agentDef: localAgents.find(agent => agent.id === 'deepseek-harness')!,
      bin,
      cwd: dir,
      prompt: 'Read the fixture',
      permissionMode: 'auto',
      mcpServers: [],
      signal: AbortSignal.timeout(10_000),
      callbacks: {
        onThreadId: noop, onStatus: noop, onReasoningDelta: noop, onReasoningComplete: noop,
        onMessageDelta: noop, onMessageComplete: noop, onToolStarted: noop, onToolUpdated: noop,
        onToolFinished: noop, onPlanUpdate: noop, onUsageUpdate: noop, onApprovalRequest: async () => true,
      },
    });
    const launches = (await readFile(path.join(dir, 'launch.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(launches.length, 1);
    const { argv, patch } = launches[0];
    assert.deepEqual(argv.slice(0, 3), ['--profile', 'acp', '--patch']);
    assert.equal(argv.length, 4);
    const modulePath = fileURLToPath(new URL('../gateway/dsh-tool-argument-recovery.mjs', import.meta.url));
    assert.deepEqual(patch, [{ insert: [{ id: 'openmotion-tool-argument-recovery', name: modulePath }] }]);
    assert.ok((await stat(modulePath)).isFile());
    await assert.rejects(stat(path.dirname(argv[3])), { code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SuperAgentConversations executes ACP Agent end-to-end with mcp-http-relay, diffs, plans, permission gate, and usage', () => fixture(async store => {
  const scriptDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-acp-mock-'));
  const acpBin = path.join(scriptDir, 'mock-acp.mjs');
  const script = `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import readline from 'node:readline';

let mcpCfg = null;
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const notif = update => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-1', update } });

async function callMcpTool(name, args) {
  if (!mcpCfg) throw new Error('missing mcpCfg');
  const env = { ...process.env };
  for (const item of mcpCfg.env || []) env[item.name] = item.value;
  return await new Promise((resolve, reject) => {
    const child = spawn(mcpCfg.command, mcpCfg.args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const responses = [];
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', line => {
      try {
        const msg = JSON.parse(line);
        responses.push(msg);
        if (msg.id === 1) {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\\n');
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) + '\\n');
        } else if (msg.id === 2) {
          child.stdin.end();
          resolve(msg.result);
        }
      } catch {}
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (!responses.some(r => r.id === 2)) reject(new Error('relay exited ' + code + ' ' + out));
    });
    child.stderr.on('data', d => { out += d.toString(); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'mock', version: '1.0' } } }) + '\\n');
  });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let pendingPermResolve = null;

async function handleRpc(msg) {
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false } } });
  } else if (msg.method === 'session/new') {
    mcpCfg = msg.params?.mcpServers?.[0] || null;
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'acp-sess-1',
        configOptions: [
          { id: 'model', category: 'model', options: [{ value: 'gemini-3-pro' }] },
          { id: 'thought_level', category: 'thought_level', options: [{ value: 'medium' }] },
        ],
      },
    });
  } else if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    notif({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Planning file update and Design project creation.' } });
    notif({
      sessionUpdate: 'plan',
      entries: [
        { content: 'Run version command', status: 'in_progress' },
        { content: 'Create Design Studio artifact', status: 'pending' },
      ],
    });
    notif({
      sessionUpdate: 'tool_call',
      toolCallId: 'tc-cmd-1',
      name: 'run_command',
      kind: 'execute',
      title: 'Check Node runtime',
      rawInput: { CommandLine: 'node -v' },
      status: 'in_progress',
    });
    const permRes = await new Promise(res => {
      pendingPermResolve = res;
      send({
        jsonrpc: '2.0',
        id: 901,
        method: 'session/request_permission',
        params: {
          toolCall: { toolCallId: 'tc-cmd-1', title: 'Run node -v', kind: 'execute' },
          options: [
            { optionId: 'allow_once', kind: 'allow_once', name: 'Allow' },
            { optionId: 'reject_once', kind: 'reject_once', name: 'Reject' },
          ],
        },
      });
    });
    notif({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'tc-cmd-1',
      status: permRes?.outcome?.outcome === 'selected' ? 'completed' : 'failed',
      rawOutput: { exitCode: 0, output: 'v26.11.1' },
    });
    notif({
      sessionUpdate: 'tool_call',
      toolCallId: 'tc-edit-1',
      name: 'replace_file_content',
      kind: 'edit',
      title: 'Update notes.md',
      locations: [{ path: 'notes.md', line: 1 }],
      status: 'completed',
      content: [{ type: 'diff', path: 'notes.md', oldText: '# Old', newText: '# New\\nDetails' }],
    });

    notif({
      sessionUpdate: 'tool_call',
      toolCallId: 'tc-mcp-1',
      name: 'call_mcp_tool',
      title: 'Call MCP openmotion_design_project',
      rawInput: { ToolName: 'openmotion_design_project', Arguments: { action: 'create', scenario: 'prototype', title: 'ACP Relay Demo' } },
      status: 'in_progress',
    });
    const mcpResult = await callMcpTool('openmotion_design_project', {
      action: 'create',
      scenario: 'prototype',
      title: 'ACP Relay Demo',
      requestId: 'req-acp-design-1',
    });
    notif({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'tc-mcp-1',
      status: mcpResult?.isError ? 'failed' : 'completed',
      rawOutput: mcpResult?.content?.[0]?.text || '{}',
    });

    notif({
      sessionUpdate: 'plan',
      entries: [
        { content: 'Run version command', status: 'completed' },
        { content: 'Create Design Studio artifact', status: 'completed' },
      ],
    });
    notif({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '| Check | Result |\\n| --- | --- |\\n| Node | v26.11.1 |\\n' } });
    notif({ sessionUpdate: 'usage_update', prompt_cache_hit_tokens: 70, cache_write_input_tokens: 0, inputTokens: 120, outputTokens: 45, totalTokens: 165 });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { total_tokens: 165 } } });
  }
}

rl.on('line', line => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method && pendingPermResolve) {
    const res = pendingPermResolve;
    pendingPermResolve = null;
    res(msg.result);
    return;
  }
  void handleRpc(msg);
});
`;
  await writeFile(acpBin, script, { mode: 0o755 });

  const service = new SuperAgentConversations(store, {
    resolve: async bin => (bin === 'agy' ? acpBin : null),
  });
  try {
    const chat = await service.create({ engine: 'antigravity', model: 'gemini-3-pro-medium', permissionMode: 'on-request' });
    await service.start(chat.id, { requestId: 'req-acp-1', text: 'Inspect environment and build demo' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => fakePhase1(store),
    });

    let done = await service.get(chat.id);
    for (let i = 0; i < 240 && (done.state === 'running' || done.state === 'waiting'); i++) {
      if (done.approvals.length > 0) {
        assert.equal(done.state, 'waiting');
        await service.answer(chat.id, done.approvals[0].id, true);
      }
      await new Promise(r => setTimeout(r, 25));
      done = await service.get(chat.id);
    }

    assert.equal(done.state, 'idle', `Expected idle, got ${done.state} (${done.error || ''})`);
    assert.equal(done.threadId, 'acp-sess-1');
    assert.equal(done.turnActivity, undefined);
    assert.ok(typeof done.lastTurnDurationMs === 'number' && done.lastTurnDurationMs >= 0);
    assert.ok(done.modelDurationMs! >= 0);
    assert.deepEqual(done.lastTurnUsage, { inputTokens: 120, cachedInputTokens: 70, cacheWriteInputTokens: 0, outputTokens: 45, totalTokens: 165 });
    assert.deepEqual(done.turnUsageDeltas?.['1'], done.lastTurnUsage);

    const reasoningMsg = done.messages.find(m => m.role === 'reasoning');
    assert.ok(reasoningMsg && reasoningMsg.status === 'completed');
    assert.match(reasoningMsg.text, /Planning file update/);

    const cmdTool = done.messages.find(m => m.role === 'tool' && m.toolEvent?.category === 'command');
    assert.equal(cmdTool?.toolEvent?.command, 'node -v');
    assert.equal(cmdTool?.toolEvent?.exitCode, 0);
    assert.equal(cmdTool?.toolEvent?.status, 'completed');

    const editTool = done.messages.find(m => m.role === 'tool' && m.toolEvent?.category === 'file_edit');
    assert.equal(editTool?.toolEvent?.fileOp?.path, 'notes.md');
    assert.equal(editTool?.toolEvent?.fileOp?.addedLines, 2);
    assert.equal(editTool?.toolEvent?.fileOp?.removedLines, 1);

    const mcpTool = done.messages.find(m => m.role === 'tool' && m.toolEvent?.tool === 'openmotion_design_project');
    assert.equal(mcpTool?.toolEvent?.status, 'completed');
    assert.ok(mcpTool?.toolEvent?.artifactId);

    assert.ok(done.artifacts.some(a => a.kind === 'design-project' && a.title === 'ACP Relay Demo'));
    assert.ok(done.messages.some(m => m.role === 'assistant' && m.text.includes('| Node | v26.11.1 |')));
  } finally {
    await service.close();
    await rm(scriptDir, { recursive: true, force: true });
  }
}));

test('ACP mcp-http-relay advertises 15 lean Kernel v2 opendesign_* tools (< 28 KB) and executes them end-to-end', () => fixture(async store => {
  const { Phase1Service } = await import('../phase1.ts');
  const { gatewayFor } = await import('../gateway/service.ts');
  gatewayFor(store).options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async () => ({ cancelled: true }),
  });
  const scriptDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-acp-kv2-'));
  const acpBin = path.join(scriptDir, 'mock-acp-kv2.mjs');
  const script = `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import readline from 'node:readline';

let mcpCfg = null;
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const notif = update => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-kv2-1', update } });

async function runRelaySequence() {
  if (!mcpCfg) throw new Error('missing mcpCfg');
  const env = { ...process.env };
  for (const item of mcpCfg.env || []) env[item.name] = item.value;
  return await new Promise((resolve, reject) => {
    const child = spawn(mcpCfg.command, mcpCfg.args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = {};
    let stderr = '';
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', line => {
      try {
        const msg = JSON.parse(line);
        if (msg.id === 1) {
          out.init = msg.result;
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\\n');
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\\n');
        } else if (msg.id === 2) {
          out.tools = msg.result.tools;
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'opendesign://workflow/game/start' } }) + '\\n');
        } else if (msg.id === 3) {
          out.workflow = msg.result;
          child.stdin.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'opendesign_capability_run', arguments: { capabilityId: 'text-to-image', model: 'codex:image-generation', prompt: 'pixel fox', dryRun: true } },
          }) + '\\n');
        } else if (msg.id === 4) {
          out.dryRun = msg.result;
          child.stdin.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'opendesign_project_write', arguments: { action: 'create', studio: 'design', scenario: 'prototype', title: 'Kernel V2 ACP Demo', requestId: 'req-kv2-acp-1' } },
          }) + '\\n');
        } else if (msg.id === 5) {
          out.created = msg.result;
          child.stdin.end();
          resolve(out);
        }
      } catch {}
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (!out.created) reject(new Error('relay exited ' + code + ' ' + stderr));
    });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'antigravity-mock', version: '1.5.13' } } }) + '\\n');
  });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false } } });
  } else if (msg.method === 'session/new') {
    mcpCfg = msg.params?.mcpServers?.[0] || null;
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'acp-kv2-1' } });
  } else if (msg.method === 'session/prompt') {
    const seq = await runRelaySequence();
    notif({
      sessionUpdate: 'tool_call',
      toolCallId: 'tc-kv2-dry',
      name: 'mcp_openmotion_opendesign_capability_run',
      title: 'opendesign_capability_run',
      rawInput: { capabilityId: 'text-to-image', prompt: 'pixel fox', dryRun: true },
      status: 'completed',
      rawOutput: seq.dryRun?.content?.[0]?.text || '{}',
    });
    notif({
      sessionUpdate: 'tool_call',
      toolCallId: 'tc-kv2-create',
      name: 'mcp_openmotion_opendesign_project_write',
      title: 'opendesign_project_write',
      rawInput: { action: 'create', studio: 'design', scenario: 'prototype', title: 'Kernel V2 ACP Demo' },
      status: 'completed',
      rawOutput: seq.created?.content?.[0]?.text || '{}',
    });
    notif({
      sessionUpdate: 'agent_message_chunk',
      content: {
        type: 'text',
        text: JSON.stringify({
          toolCount: seq.tools.length,
          toolBytes: Buffer.byteLength(JSON.stringify(seq.tools), 'utf8'),
          allOpendesign: seq.tools.every(t => t.name.startsWith('opendesign_')),
          hasWorkflowText: Boolean(seq.workflow?.contents?.[0]?.text?.includes('opendesign_project_write')),
          dryRunOk: !seq.dryRun?.isError && JSON.parse(seq.dryRun.content[0].text).dryRun === true,
          dryRunRaw: seq.dryRun,
        }),
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`;
  await writeFile(acpBin, script, { mode: 0o755 });

  const service = new SuperAgentConversations(store, {
    resolve: async bin => (bin === 'agy' ? acpBin : null),
  });
  try {
    const chat = await service.create({ engine: 'antigravity', model: 'gemini-4-neon', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-acp-kv2-1', text: 'Verify Kernel v2 over ACP relay' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle', `Expected idle, got ${done.state} (${done.error || ''})`);
    const assistant = done.messages.find(m => m.role === 'assistant');
    assert.ok(assistant);
    const summary = JSON.parse(assistant.text);
    assert.equal(summary.toolCount, 15);
    assert.equal(summary.allOpendesign, true);
    assert.ok(summary.toolBytes < 28 * 1024, `Expected < 28 KB total tools/list over ACP relay, got ${summary.toolBytes}`);
    assert.equal(summary.hasWorkflowText, true);
    assert.equal(summary.dryRunOk, true, JSON.stringify(summary.dryRunRaw));
    assert.ok(done.messages.some(m => m.role === 'tool' && m.toolEvent?.tool === 'opendesign_capability_run' && m.toolEvent?.status === 'completed'));
    assert.ok(done.artifacts.some(a => a.kind === 'design-project' && a.title === 'Kernel V2 ACP Demo'));
  } finally {
    await service.close();
    await rm(scriptDir, { recursive: true, force: true });
  }
}));

test('SuperAgentConversations normalizes Codex reasoning, commandExecution, fileChange, plan, and token usage', () => fixture(async store => {
  class RichCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'codex-thread-rich' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/started', params: {} });
          this.onNotification({ method: 'item/started', params: { item: { id: 'empty-reasoning', type: 'reasoning' } } });
          this.onNotification({ method: 'item/reasoning/summaryTextDelta', params: { itemId: 'empty-reasoning', delta: ' ' } });
          this.onNotification({ method: 'item/completed', params: { item: { id: 'empty-reasoning', type: 'reasoning', summary: [], content: [] } } });
          this.onNotification({ method: 'item/started', params: { item: { id: 'r1', type: 'reasoning' } } });
          this.onNotification({ method: 'item/reasoning/summaryTextDelta', params: { itemId: 'r1', delta: 'Checking repository files' } });
          this.onNotification({ method: 'item/completed', params: { item: { id: 'r1', type: 'reasoning', summary: [{ text: 'Checking repository files' }] } } });
          this.onNotification({ method: 'turn/plan/updated', params: { plan: [{ step: 'Edit readme', status: 'completed' }] } });
          this.onNotification({ method: 'item/started', params: { item: { id: 'c1', type: 'commandExecution', command: 'echo ok' } } });
          this.onNotification({ method: 'item/completed', params: { item: { id: 'c1', type: 'commandExecution', command: 'echo ok', exitCode: 0, stdout: 'ok\n', status: 'completed' } } });
          this.onNotification({
            method: 'item/completed',
            params: {
              item: {
                id: 'f1',
                type: 'fileChange',
                status: 'completed',
                changes: [{ path: 'README.md', kind: 'update', diff: '--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n-old\n+new line 1\n+new line 2\n' }],
              },
            },
          });
          this.onNotification({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { total: { inputTokens: 80, outputTokens: 20, totalTokens: 100 } } } });
          this.onNotification({
            method: 'item/completed',
            params: { item: {
              id: 'validation', type: 'mcpToolCall', tool: 'openmotion_game_validate', status: 'completed',
              result: {
                content: [{ type: 'text', text: 'Validation details '.repeat(170) }],
                structuredContent: { id: 'game-id', passed: false },
              },
            } },
          });
          this.onNotification({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Updated `README.md`.' } } });
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        });
        return { turn: { id: 't1' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: RichCodexRpc as unknown as typeof AssetAgentRpc,
  });
  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-codex-rich-1', text: 'Update README' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => fakePhase1(store),
    });

    const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));

    assert.equal(done.state, 'idle');
    assert.deepEqual(done.lastTurnUsage, { inputTokens: 80, outputTokens: 20, totalTokens: 100 });
    assert.deepEqual(
      done.messages.filter(m => m.role === 'reasoning').map(m => ({ text: m.text, status: m.status })),
      [{ text: 'Checking repository files', status: 'completed' }],
    );
    const cmdMsg = done.messages.find(m => m.role === 'tool' && m.toolEvent?.category === 'command');
    assert.equal(cmdMsg?.toolEvent?.command, 'echo ok');
    assert.equal(cmdMsg?.toolEvent?.exitCode, 0);
    const fileMsg = done.messages.find(m => m.role === 'tool' && m.toolEvent?.tool === 'fileChange');
    assert.equal(fileMsg?.toolEvent?.fileOp?.path, 'README.md');
    assert.equal(fileMsg?.toolEvent?.fileOp?.addedLines, 2);
    assert.equal(fileMsg?.toolEvent?.fileOp?.removedLines, 1);
    const validation = done.messages.find(m => m.toolEvent?.tool === 'openmotion_game_validate')?.toolEvent;
    assert.equal(validation?.status, 'completed');
    assert.equal(validation?.validationPassed, false);
    assert(validation?.outputPreview?.endsWith('…'));
  } finally {
    await service.close();
  }
}));

test('SuperAgentConversations captures Claude thinking_delta, Bash/Edit classification, and usage', () => fixture(async store => {
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/claude',
    runClaude: async ({ onEvent }) => {
      await onEvent({ type: 'system', session_id: 'claude-rich-1' });
      await onEvent({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking', id: 'th-1' } } });
      await onEvent({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Inspecting project structure' } } });
      await onEvent({ type: 'stream_event', event: { type: 'content_block_stop' } });
      await onEvent({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'tu-bash', name: 'Bash', input: { command: 'ls -la', description: 'List directory' } },
          ],
        },
      });
      await onEvent({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'tu-bash', content: 'README.md\n', is_error: false },
          ],
        },
      });
      await onEvent({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Listed workspace files.' }] },
      });
      await onEvent({ type: 'result', is_error: false, duration_api_ms: 23, usage: { input_tokens: 40, cache_read_input_tokens: 20, cache_creation_input_tokens: 5, output_tokens: 15 } });
    },
  });

  try {
    const chat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-claude-rich-1', text: 'List workspace' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => fakePhase1(store),
    });

    const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));

    assert.equal(done.state, 'idle');
    assert.equal(done.modelDurationMs, 23);
    assert.deepEqual(done.lastTurnUsage, { inputTokens: 65, cachedInputTokens: 20, cacheWriteInputTokens: 5, outputTokens: 15, totalTokens: 80 });
    const reasoning = done.messages.find(m => m.role === 'reasoning');
    assert.ok(reasoning?.text.includes('Inspecting project structure'));
    const bashMsg = done.messages.find(m => m.role === 'tool' && m.toolEvent?.tool === 'Bash');
    assert.equal(bashMsg?.toolEvent?.category, 'command');
    assert.equal(bashMsg?.toolEvent?.command, 'ls -la');
    assert.equal(bashMsg?.toolEvent?.status, 'completed');
  } finally {
    await service.close();
  }
}));

test('detectIntentFromPrompt, inferSuperAgentIntent, generateSuperAgentTitle, and superAgentIntentMeta classify tasks cleanly', () => {
  assert.equal(modeToSuperAgentIntent('coding'), 'coding');
  assert.equal(modeToSuperAgentIntent('design'), 'design');
  assert.equal(modeToSuperAgentIntent('research'), 'research');
  assert.equal(modeToSuperAgentIntent('visualization'), 'visualization');
  assert.equal(modeToSuperAgentIntent('motion'), 'video');
  assert.equal(modeToSuperAgentIntent('deck'), 'slides');
  assert.equal(modeToSuperAgentIntent('document'), 'document');
  assert.equal(modeToSuperAgentIntent('poster'), 'poster');

  assert.equal(detectIntentFromPrompt('Fix the bug in dashboard.tsx'), 'coding');
  assert.equal(detectIntentFromPrompt('帮我写个单元测试检查 parser.ts'), 'coding');
  assert.equal(detectIntentFromPrompt('[Mode: Game Studio] Build a wave shooter'), 'game');
  assert.equal(detectIntentFromPrompt('[Mode: Research a topic | Deliverable: Visual Report] Compare platforms'), 'research');
  assert.equal(detectIntentFromPrompt('[Mode: Visualization | Visual type: KPI Dashboard] Build telemetry view'), 'visualization');
  assert.equal(detectIntentFromPrompt('[Mode: Design Studio · HTML Design | Module: Prototype] Create a fintech landing page'), 'design');
  assert.equal(detectIntentFromPrompt('[Mode: Design Studio · HTML Design | Module: Slide deck] Create a 6-slide deck'), 'slides');
  assert.equal(detectIntentFromPrompt('[Mode: Design Studio · HTML Design | Module: Document] Write an annual report'), 'document');
  assert.equal(detectIntentFromPrompt('[Mode: Design Studio · HTML Design | Module: Poster] Design an event poster'), 'poster');
  assert.equal(detectIntentFromPrompt('[Mode: Design Studio · Image Artwork] Generate a neon hero banner'), 'image');
  assert.equal(detectIntentFromPrompt('Build a retro arcade shooter game'), 'game');
  assert.equal(detectIntentFromPrompt('帮我写一个贪吃蛇小游戏'), 'game');
  assert.equal(detectIntentFromPrompt('Design a SaaS pricing landing page'), 'website');
  assert.equal(detectIntentFromPrompt('Create a 6-slide pitch deck'), 'slides');
  assert.equal(detectIntentFromPrompt('Create a 15s motion video launch reel'), 'video');
  assert.equal(detectIntentFromPrompt('Generate a poster image for autumn coffee'), 'image');
  assert.equal(detectIntentFromPrompt('Generate a cover image for a cozy farming game'), 'image');
  assert.equal(detectIntentFromPrompt('Create a game cover'), 'image');
  assert.equal(detectIntentFromPrompt('Create a poster for my game'), 'image');
  assert.equal(detectIntentFromPrompt('create a cover image for the game'), 'image');
  assert.equal(detectIntentFromPrompt('make a poster for a music festival'), 'image');
  assert.equal(detectIntentFromPrompt('A poster for a weekend music festival'), 'image');
  assert.equal(detectIntentFromPrompt('Build a 2D game and generate a cover image for it'), 'game');
  assert.equal(detectIntentFromPrompt('帮我生成一张游戏封面图'), 'image');
  assert.equal(detectIntentFromPrompt('做一张游戏海报'), 'image');
  assert.equal(detectIntentFromPrompt('画一只橘猫'), 'image');
  assert.equal(detectIntentFromPrompt('Compose ambient synth music soundtrack'), 'audio');
  assert.equal(detectIntentFromPrompt('Create a brand kit for our studio'), 'brand');
  assert.equal(detectIntentFromPrompt('A cover letter for my application'), 'chat');
  assert.equal(detectIntentFromPrompt('What is the capital of France?'), 'chat');

  // Pure greetings vs creative briefs
  assert.equal(isGreetingOrSmallTalkPrompt('你好'), true);
  assert.equal(isGreetingOrSmallTalkPrompt('hi!'), true);
  assert.equal(isGreetingOrSmallTalkPrompt('在吗？'), true);
  assert.equal(isGreetingOrSmallTalkPrompt('你好，帮我做个贪吃蛇小游戏'), false);
  assert.equal(isGreetingOrSmallTalkPrompt('太空像素风生存挑战'), false);

  // Explicit-signal turn intent resolution: never hijack neutral or studio turns via prompt regex (OPEND-6880)
  assert.equal(resolveTurnChatIntent({ mode: 'game', text: '你好' }), 'chat');
  assert.equal(resolveTurnChatIntent({ mode: 'game', text: '帮我生成一张猫的图片' }), 'game');
  assert.equal(resolveTurnChatIntent({ mode: 'image', text: 'A poster for a weekend music festival' }), 'image');
  assert.equal(resolveTurnChatIntent({ mode: 'game', text: '太空像素风生存挑战' }), 'game');
  assert.equal(resolveTurnChatIntent({ mode: 'design', text: '帮我做一个独立游戏官网' }), 'design');
  assert.equal(resolveTurnChatIntent({ mode: 'design', text: '帮我做一个 15 秒动效宣传片' }), 'design');
  assert.equal(resolveTurnChatIntent({ mode: 'motion', text: '帮我写一个贪吃蛇小游戏' }), 'video');
  assert.equal(resolveTurnChatIntent({ mode: 'coding', text: 'hello', workingDir: '/tmp/repo' }), 'coding');
  assert.equal(resolveTurnChatIntent({ currentIntent: 'image', text: 'make it warmer and higher contrast' }), 'image');
  assert.equal(resolveTurnChatIntent({ currentIntent: 'slides', text: '做两页幻灯片，标题甲、乙' }), 'slides');
  assert.equal(
    resolveTurnChatIntent({
      currentIntent: 'game',
      hasPrimaryProject: true,
      mode: 'game',
      text: '帮我加一段轻快背景音乐',
    }),
    'game',
  );
  // Neutral super-agent prompts stay neutral ('chat') even when mentioning games or bug fixes
  for (const prompt of [
    '帮我做一个游戏宣传片',
    '做一份游戏商业计划书 PPT',
    '帮我做一个独立游戏官网',
    '给游戏配 BGM',
    '修复小游戏里的报错',
    '改 game.js bug',
    'A 15-second launch video for my product',
    'Create an image-based game',
  ]) {
    assert.equal(resolveTurnChatIntent({ text: prompt }), 'chat', `neutral prompt must stay chat: ${prompt}`);
  }

  // Project-less sessions whose prompt is a greeting or non-game standalone media downgrade cleanly
  assert.equal(
    resolveArtifactChatIntent('game', { kind: 'asset-image', title: 'Cat vs Dog' }, { allowDowngrade: true }),
    'image',
  );
  assert.equal(
    resolveArtifactChatIntent('game', { kind: 'asset-image', title: 'Pond Cover' }, { allowDowngrade: false }),
    undefined,
  );
  assert.equal(
    inferSuperAgentIntent({
      intent: 'game',
      artifacts: [{ id: 'img-1', kind: 'asset-image', title: 'Cat vs Dog', createdAt: 1, updatedAt: 1 }],
      messages: [{ id: 'm1', role: 'user', text: '猫狗大战', createdAt: 1 }],
    }),
    'image',
  );
  assert.equal(
    inferSuperAgentIntent({
      intent: 'game',
      artifacts: [],
      messages: [{ id: 'm1', role: 'user', text: '你好', createdAt: 1 }],
    }),
    'chat',
  );
  assert.equal(
    superAgentChatPresentation({
      id: 'chat-cat-dog',
      title: '猫狗大战',
      intent: 'game',
      engine: 'pilot',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: 'm1', role: 'user', text: '猫狗大战', createdAt: 1 }],
      artifacts: [{ id: 'img-1', kind: 'asset-image', title: 'Cat vs Dog', createdAt: 1, updatedAt: 1 }],
      approvals: [],
    }).intent,
    'image',
  );
  assert.equal(
    superAgentChatPresentation({
      id: 'chat-hello',
      title: '你好',
      intent: 'game',
      engine: 'pilot',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: 'm1', role: 'user', text: '你好', createdAt: 1 }],
      artifacts: [],
      approvals: [],
    }).intent,
    'chat',
  );

  // Neutral turns without artifacts never fall back to keyword regex on reload or after Choice Card turns
  assert.equal(
    inferSuperAgentIntent({
      intent: 'chat',
      artifacts: [],
      messages: [{ id: 'm1', role: 'user', text: '帮我做一个游戏宣传片', createdAt: 1 }],
    }),
    'chat',
  );
  assert.equal(
    inferSuperAgentIntent({
      intent: undefined,
      artifacts: [],
      messages: [{ id: 'm1', role: 'user', text: '修复小游戏里的报错', createdAt: 1 }],
    }),
    'chat',
  );
  // Standalone audio delivered for a game prompt keeps its audio presentation instead of hijacking to game
  assert.equal(
    superAgentChatPresentation({
      id: 'chat-bgm',
      title: '给游戏配 BGM',
      intent: 'audio',
      engine: 'pilot',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: 'm1', role: 'user', text: '给游戏配 BGM', createdAt: 1 }],
      artifacts: [{ id: 'bgm-1', kind: 'asset-audio', title: 'Game BGM', createdAt: 1, updatedAt: 1 }],
      approvals: [],
    }).intent,
    'audio',
  );
  // Explicit Design Studio prior stays grounded before artifacts land even if prompt mentions "game"
  assert.equal(
    inferSuperAgentIntent({
      intent: 'design',
      artifacts: [],
      messages: [{ id: 'm1', role: 'user', text: '帮我做一个独立游戏官网', mode: 'design', createdAt: 1 }],
    }),
    'design',
  );

  // Artifact intent overrides earlier generic chat state
  assert.equal(
    inferSuperAgentIntent({
      intent: 'chat',
      artifacts: [{ id: 'a1', kind: 'design-project', scenario: 'prototype', title: 'Landing Demo', createdAt: 1, updatedAt: 1 }],
      messages: [{ id: 'm1', role: 'user', text: 'hello', createdAt: 1 }],
    }),
    'website',
  );
  // Supporting media assets generated for a game must never hijack its game intent before or after game-project lands
  assert.equal(
    inferSuperAgentIntent({
      intent: 'game',
      artifacts: [
        { id: 'bgm', kind: 'asset-audio', title: 'Pond BGM', createdAt: 1, updatedAt: 1 },
        { id: 'cover', kind: 'asset-image', title: 'Pond Cover', createdAt: 2, updatedAt: 2 },
      ],
      messages: [{ id: 'm1', role: 'user', text: '做一个 3D 白天鹅池塘收集金币小游戏，再配一段轻快背景音乐', createdAt: 1 }],
    }),
    'game',
  );
  assert.equal(
    inferSuperAgentIntent({
      intent: 'audio',
      artifacts: [
        { id: 'game:swan', kind: 'game-project', projectId: 'swan', title: 'Swan Pond', createdAt: 1, updatedAt: 1 },
        { id: 'bgm', kind: 'asset-audio', title: 'Pond BGM', createdAt: 2, updatedAt: 2 },
      ],
      messages: [{ id: 'm1', role: 'user', text: '做一个 3D 白天鹅池塘收集金币小游戏', createdAt: 1 }],
    }),
    'game',
  );
  // Coding tool execution classifies unlabeled turns as coding
  assert.equal(
    inferSuperAgentIntent({
      intent: undefined,
      artifacts: [],
      messages: [
        { id: 'm1', role: 'user', text: 'check this repo', createdAt: 1 },
        { id: 't1', role: 'tool', text: 'Ran command', createdAt: 2, toolEvent: { tool: 'Bash', category: 'command', label: 'git status' } },
      ],
    }),
    'coding',
  );

  // Title generation preserves short prompts, strips noise, and upgrades generic hello titles
  assert.equal(generateSuperAgentTitle({ prompt: 'Build a retro arcade shooter game' }), 'Build a retro arcade shooter game');
  assert.equal(generateSuperAgentTitle({ prompt: '[Mode: Coding] Please fix bug in server.ts' }), 'fix bug in server.ts');
  assert.equal(generateSuperAgentTitle({ prompt: '[Mode: Design Studio · HTML Design | Module: Prototype] Build a clean dashboard' }), 'Build a clean dashboard');
  assert.equal(generateSuperAgentTitle({ prompt: '帮我写一个贪吃蛇小游戏' }), '写一个贪吃蛇小游戏');
  assert.equal(
    generateSuperAgentTitle({
      currentTitle: 'hello',
      prompt: 'Create a neon status card prototype with openmotion_design_project',
      artifactTitle: 'Neon Status Card Prototype',
    }),
    'Neon Status Card Prototype',
  );

  assert.equal(superAgentIntentMeta('coding').icon, 'code-s-slash-line');
  assert.deepEqual(superAgentIntentMeta('design'), { icon: 'palette-line', tone: 'image', label: 'Design Studio' });
  assert.deepEqual(superAgentIntentMeta('research'), { icon: 'book-open-line', tone: 'agent', label: 'Research' });
  assert.deepEqual(superAgentIntentMeta('visualization'), { icon: 'bar-chart-box-line', tone: 'coding', label: 'Visualization' });
  assert.equal(superAgentIntentMeta('website').icon, 'layout-line');
  assert.equal(superAgentIntentMeta('chat').icon, 'chat-1-line');
});

test('SuperAgentConversations executes Coding mode without creative MCP tools and updates intent/title from Turn 2', () => fixture(async store => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'sa-coding-workdir-'));
  let capturedClaudeCwd = '';
  let capturedClaudePrompt = '';
  let capturedClaudeInstructions = '';
  let capturedClaudeMcpPath = '';
  let capturedMcpServers: Record<string, unknown> = { unexpected: true };
  let capturedCodexStartParams: any = null;

  class CodingCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') {
        capturedCodexStartParams = params;
        return { thread: { id: 'codex-coding-thread' } };
      }
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/started', params: {} });
          this.onNotification({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Repo checked.' } } });
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        });
        return { turn: { id: 't1' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async engine => `/usr/local/bin/${engine}`,
    rpc: CodingCodexRpc as unknown as typeof AssetAgentRpc,
    runClaude: async opts => {
      capturedClaudeCwd = opts.cwd;
      capturedClaudePrompt = opts.prompt;
      capturedClaudeInstructions = opts.instructions;
      capturedClaudeMcpPath = opts.mcpConfigPath;
      capturedMcpServers = JSON.parse(await readFile(opts.mcpConfigPath, 'utf8')).mcpServers;
      await opts.onEvent({ type: 'system', session_id: 'claude-coding-1' });
      const reply = opts.prompt === 'hello' ? 'Hi! Ready to help with coding.' : 'All unit tests pass.';
      await opts.onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });
      await opts.onEvent({ type: 'result', is_error: false });
    },
  });

  try {
    const resolvedWorkDir = await realpath(workDir);
    const claudeChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(claudeChat.id, {
      requestId: 'req-coding-claude-1',
      mode: 'coding',
      workingDir: workDir,
      text: 'hello',
    }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => fakePhase1(store),
    });

    const claudeDone = await service.waitForChat(claudeChat.id, AbortSignal.timeout(15_000));

    assert.equal(claudeDone.state, 'idle');
    assert.equal(claudeDone.intent, 'coding');
    assert.equal(claudeDone.workingDir, resolvedWorkDir);
    assert.equal(capturedClaudeCwd, resolvedWorkDir);
    assert.equal(capturedClaudePrompt, 'hello');
    assert.doesNotMatch(capturedClaudePrompt, /<openmotion-workspace-context>/);
    assert.match(capturedClaudeInstructions, /T3 Code/i);
    assert.deepEqual(capturedMcpServers, {});
    assert.equal(capturedClaudeMcpPath.startsWith(resolvedWorkDir), false);

    // Turn 2 with a concrete task should upgrade generic "hello" title automatically
    await service.start(claudeChat.id, {
      requestId: 'req-coding-claude-2',
      mode: 'coding',
      text: 'Fix failing parser test in parser.test.ts',
    }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => fakePhase1(store),
    });
    const afterTurn2 = await service.waitForChat(claudeChat.id, AbortSignal.timeout(15_000));
    assert.equal(afterTurn2.title, 'Fix failing parser test in parser.test.ts');

    // Codex in coding mode uses workspace-write sandbox & no creative dynamicTools
    const codexChat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(codexChat.id, {
      requestId: 'req-coding-codex-1',
      mode: 'coding',
      text: 'Run git status',
    }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => fakePhase1(store),
    });
    await service.waitForChat(codexChat.id, AbortSignal.timeout(15_000));
    assert.equal(capturedCodexStartParams?.sandbox, 'workspace-write');
    assert.deepEqual(capturedCodexStartParams?.dynamicTools, []);

    const summaries = await service.list();
    assert.equal(summaries.find(item => item.id === claudeChat.id)?.intent, 'coding');
    assert.equal(summaries.find(item => item.id === codexChat.id)?.intent, 'coding');
  } finally {
    await service.close();
    await rm(workDir, { recursive: true, force: true });
  }
}));

test('resolveAcpModelAndEffort flattens grouped ACP configOptions and maps effort aliases cleanly', () => {
  const groupedConfig = [
    {
      id: 'model',
      category: 'model',
      options: [
        { group: 'Gemini', options: [{ value: 'gemini-4-neon' }, { value: 'gemini-4-carbon' }] },
        { group: 'Claude', options: [{ value: 'claude-opus-4' }] },
      ],
    },
    {
      id: 'reasoning_effort',
      type: 'select',
      options: [
        { group: 'Levels', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }] },
      ],
    },
  ];

  assert.deepEqual(
    resolveAcpModelAndEffort('gemini-4-neon', 'extra', groupedConfig),
    { configModelValue: 'gemini-4-neon', directModelId: 'gemini-4-neon', effortValue: 'xhigh' },
  );
  assert.deepEqual(
    resolveAcpModelAndEffort('gemini-4-neon-xhigh', undefined, groupedConfig),
    { configModelValue: 'gemini-4-neon', directModelId: 'gemini-4-neon-xhigh', effortValue: 'xhigh' },
  );
});

test('DeepSeek sends a prompt only after ACP confirms the advertised account route', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openmotion-dsh-selection-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixturePath = path.join(directory, 'dsh.mjs');
  const official = '["deepseek-official","deepseek-flash"]';
  const account = '["deepseek-account","deepseek-flash"]';
  await writeFile(fixturePath, `
import fs from 'node:fs';
import readline from 'node:readline';
const [, , mode, trace] = process.argv;
const official = ${JSON.stringify(official)};
const account = ${JSON.stringify(account)};
const state = currentValue => [{ id: 'model', category: 'model', currentValue, options: [
  { group: 'deepseek-official', options: [{ value: official }] },
  { group: 'deepseek-account', options: [{ value: account }] },
] }];
readline.createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  fs.appendFileSync(trace, JSON.stringify({ method, value: params?.value }) + '\\n');
  let result = {};
  if (method === 'session/new') result = { sessionId: 'fixture', configOptions: state(official) };
  if (method === 'session/set_config_option') {
    if (mode === 'rejected') {
      console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Selection rejected' } }));
      return;
    }
    if (mode !== 'missing-confirmation') result = { configOptions: state(mode === 'accepted' ? params.value : official) };
  }
  if (method === 'session/prompt') result = { stopReason: 'end_turn', usage: { inputTokens: 20, cachedReadTokens: 0, cachedWriteTokens: 4, outputTokens: 3, totalTokens: 23 } };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});
`, 'utf8');
  const definition = localAgents.find(agent => agent.id === 'deepseek-harness')!;
  const noop = () => {};
  const settings = [
    { mode: 'accepted', requested: 'deepseek-account/deepseek-flash', sentSelection: true, sentPrompt: true },
    { mode: 'rejected', requested: 'deepseek-account/deepseek-flash', sentSelection: true, sentPrompt: false },
    { mode: 'wrong-route', requested: 'deepseek-account/deepseek-flash', sentSelection: true, sentPrompt: false },
    { mode: 'missing-confirmation', requested: 'deepseek-account/deepseek-flash', sentSelection: true, sentPrompt: false },
    { mode: 'ambiguous', requested: 'deepseek-flash', sentSelection: false, sentPrompt: false },
  ];
  for (const { mode, requested, sentSelection, sentPrompt } of settings) {
    const tracePath = path.join(directory, mode + '.jsonl');
    const resolved: string[] = [];
    const usages: unknown[] = [];
    const run = runAcpAdapter({
      agentDef: {
        ...definition,
        acpArgs: [fixturePath, mode, tracePath],
        acpFallbacks: [[fixturePath, 'unexpected-fallback', tracePath]],
      },
      bin: process.execPath,
      cwd: directory,
      model: requested,
      prompt: 'Create a game',
      permissionMode: 'auto',
      mcpServers: [],
      signal: AbortSignal.timeout(5_000),
      callbacks: {
        onThreadId: noop, onModelResolved: id => { resolved.push(id); },
        onStatus: noop, onTitleSuggested: noop, onReasoningDelta: noop, onReasoningComplete: noop,
        onMessageDelta: noop, onMessageComplete: noop, onToolStarted: noop, onToolUpdated: noop,
        onToolFinished: noop, onPlanUpdate: noop, onUsageUpdate: usage => { usages.push(usage); }, onApprovalRequest: async () => true,
      },
    });
    if (sentPrompt) await run;
    else await assert.rejects(run, /did not confirm the selected model/, mode);
    const trace = (await readFile(tracePath, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(trace, [
      { method: 'initialize' }, { method: 'session/new' },
      ...(sentSelection ? [{ method: 'session/set_config_option', value: account }] : []),
      ...(sentPrompt ? [{ method: 'session/prompt' }] : []),
    ], mode);
    assert.deepEqual(usages, sentPrompt ? [{ inputTokens: 20, cachedInputTokens: 0, cacheWriteInputTokens: 4, outputTokens: 3, totalTokens: 23 }] : [], mode);
    assert.deepEqual(resolved, sentPrompt ? ['deepseek-account/deepseek-flash'] : [], mode);
  }
});

test('SuperAgentConversations forwards model and reasoning to Claude, Codex turn/start, and ACP re-resolved configOptions', () => fixture(async store => {
  let capturedClaudeModel: string | undefined;
  let capturedClaudeReasoning: string | undefined;
  let capturedCodexTurnStart: any = null;

  class EffortCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thr-effort-1' } };
      if (method === 'turn/start') {
        capturedCodexTurnStart = params;
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 't-effort', status: 'completed' } } });
        });
        return { turn: { id: 't-effort' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async engine => `/usr/local/bin/${engine}`,
    rpc: EffortCodexRpc as unknown as typeof AssetAgentRpc,
    runClaude: async opts => {
      capturedClaudeModel = opts.model;
      capturedClaudeReasoning = opts.reasoning;
      await opts.onEvent({ type: 'result', subtype: 'success', result: 'Done' });
    },
  });

  try {
    // 1) Claude receives both model and reasoning
    const claudeChat = await service.create({ engine: 'claude', model: 'claude-opus-4-6', reasoning: 'high', permissionMode: 'auto' });
    await service.start(claudeChat.id, {
      requestId: 'req-claude-effort-1',
      text: 'Analyze architecture',
      model: 'claude-opus-4-6',
      reasoning: 'high',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1(store) });
    await service.waitForChat(claudeChat.id, AbortSignal.timeout(15_000));
    assert.equal(capturedClaudeModel, 'claude-opus-4-6');
    assert.equal(capturedClaudeReasoning, 'high');

    // 2) Codex turn/start receives both model and effort
    const codexChat = await service.create({ engine: 'codex', model: 'gpt-5.3-codex', reasoning: 'xhigh', permissionMode: 'auto' });
    await service.start(codexChat.id, {
      requestId: 'req-codex-effort-1',
      text: 'Refactor module',
      model: 'gpt-5.3-codex',
      reasoning: 'xhigh',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1(store) });
    await service.waitForChat(codexChat.id, AbortSignal.timeout(15_000));
    assert.equal(capturedCodexTurnStart?.model, 'gpt-5.3-codex');
    assert.equal(capturedCodexTurnStart?.effort, 'xhigh');
  } finally {
    await service.close();
  }
}));

test('AssetAgentRpc classifies spawn failures, exit codes, and private stderr without leaking raw stderr text', async () => {
  // Unit checks for privacy-preserving close error classification.
  const secretToken = 'sk-secret-token-never-expose-999';
  const authErr = classifyAgentCloseError({ exitCode: 1, privateStderr: `HTTP 401 Unauthorized for ${secretToken}` });
  assert.equal(superAgentError(authErr), 'AUTH_ERROR');
  assert.ok(!authErr.message.includes(secretToken));

  for (const failure of [
    'HTTP 402 Payment Required',
    'API Error: 429 {"type":"insufficient_quota"}',
    'quota_exceeded',
    'Your cloud model balance or plan quota is used up. Top up or upgrade your plan, then try again.',
  ]) {
    const quotaErr = classifyAgentCloseError({ exitCode: 1, privateStderr: failure + ' ' + secretToken });
    assert.deepEqual(superAgentErrorAttribution(quotaErr), {
      error_code: 'TURN_FAILED', error_domain: 'user_env', error_detail: 'quota_exhausted',
    });
    assert.ok(!quotaErr.message.includes(secretToken));
  }

  const rateErr = classifyAgentCloseError({ exitCode: 1, privateStderr: `429 Too Many Requests: ${secretToken}` });
  assert.equal(superAgentError(rateErr), 'RATE_LIMITED');
  assert.ok(!rateErr.message.includes(secretToken));

  const netErr = classifyAgentCloseError({ exitCode: 1, privateStderr: `fetch failed ECONNRESET ${secretToken}` });
  assert.equal(superAgentError(netErr), 'NETWORK_ERROR');
  assert.ok(!netErr.message.includes(secretToken));

  const modelErr = classifyAgentCloseError({ exitCode: 1, privateStderr: `model not found: secret-model-${secretToken}` });
  assert.equal(superAgentError(modelErr), 'MODEL_ERROR');
  assert.ok(!modelErr.message.includes(secretToken));

  const exitErr = classifyAgentCloseError({ exitCode: 2, privateStderr: `internal stack ${secretToken}` });
  assert.equal(exitErr.message, 'Agent process exited unexpectedly (code 2)');
  assert.equal(superAgentError(exitErr), 'PROCESS_EXITED');
  assert.ok(!exitErr.message.includes(secretToken));

  assert.equal(classifyAgentCloseError({ intentional: true, exitCode: 1, privateStderr: '401' }).message, 'Agent connection closed');

  // Real spawned child process: stderr flush on immediate non-zero exit must classify safely and never leak raw stderr.
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-rpc-close-'));
  try {
    const { promise: closed, resolve: reportClose } = Promise.withResolvers<Error>();
    const rpc = new AssetAgentRpc(process.execPath, tempDir, () => {}, reportClose, ['-e', 'process.exit(0);']);
    const closeError = await closed;
    assert.ok(closeError instanceof AgentConnectionClosedError);
    await assert.rejects(rpc.request('thread/start', {}), error => error === closeError);

    const authCloseErr = await new Promise<Error>(resolve => {
      new AssetAgentRpc(
        process.execPath,
        tempDir,
        () => {},
        err => resolve(err),
        ['-e', `process.stderr.write("401 Unauthorized ${secretToken}\\n"); process.exit(1);`],
      );
    });
    assert.equal(superAgentError(authCloseErr), 'AUTH_ERROR');
    assert.ok(!authCloseErr.message.includes(secretToken));

    const exitCloseErr = await new Promise<Error>(resolve => {
      new AssetAgentRpc(
        process.execPath,
        tempDir,
        () => {},
        err => resolve(err),
        ['-e', 'process.exit(7);'],
      );
    });
    assert.equal(exitCloseErr.message, 'Agent process exited unexpectedly (code 7)');
    assert.equal(superAgentError(exitCloseErr), 'PROCESS_EXITED');

    // Real ENOENT spawn error produces SPAWN_FAILED instead of opaque "Agent connection closed".
    const spawnCloseErr = await new Promise<Error>(resolve => {
      new AssetAgentRpc(
        path.join(tempDir, 'missing-codex-binary'),
        tempDir,
        () => {},
        err => resolve(err),
        ['--version'],
      );
    });
    assert.match(spawnCloseErr.message, /Could not start Agent process \(ENOENT\)/);
    assert.equal(superAgentError(spawnCloseErr), 'SPAWN_FAILED');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('runAcpAdapter waits for stderr flush on immediate non-zero exit so auth errors are not truncated to blackbox crashes', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-acp-stderr-'));
  try {
    const scriptPath = path.join(tempDir, 'fail-acp.mjs');
    await writeFile(
      scriptPath,
      'process.stderr.write("Authentication required: please run login first\\n"); process.exit(1);\n',
      { mode: 0o755 },
    );
    const dshDef = localAgents.find(a => a.id === 'deepseek-harness')!;
    const ac = new AbortController();
    let caught: Error | undefined;
    try {
      await runAcpAdapter({
        agentDef: { ...dshDef, acpArgs: [scriptPath], acpFallbacks: [] },
        bin: process.execPath,
        cwd: tempDir,
        prompt: 'hello',
        permissionMode: 'auto',
        mcpServers: [],
        signal: ac.signal,
        callbacks: {
          onStatus: async () => {},
          onThreadId: async () => {},
          onReasoningDelta: async () => {},
          onReasoningComplete: async () => {},
          onPlanUpdate: async () => {},
          onUsageUpdate: async () => {},
          onMessageDelta: async () => {},
          onMessageComplete: async () => {},
          onToolStart: async () => {},
          onToolFinish: async () => {},
          onApproval: async () => true,
        },
      });
    } catch (error) {
      caught = error as Error;
    }
    assert.ok(caught, 'expected ACP failure');
    assert.match(caught.message, /Authentication required/i);
    assert.equal(superAgentError(caught), 'AUTH_ERROR');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('runAcpAdapter reports lifecycle stages, runtime default model, and stale session/load recovery', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-acp-telemetry-'));
  try {
    const okScript = path.join(tempDir, 'acp-telemetry-ok.mjs');
    await writeFile(
      okScript,
      `import readline from 'node:readline';
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (msg.method === 'session/load') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Session not found' } });
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'acp-fresh-sess',
        configOptions: [
          { id: 'model', category: 'model', currentValue: 'deepseek-reasoner', options: [{ value: 'deepseek-reasoner' }] },
        ],
      },
    });
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'acp-fresh-sess', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } } },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
      { mode: 0o755 },
    );

    const failInitScript = path.join(tempDir, 'acp-telemetry-fail-init.mjs');
    await writeFile(
      failInitScript,
      `import readline from 'node:readline';
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'ACP handshake rejected' } });
  }
});
`,
      { mode: 0o755 },
    );

    const dshDef = localAgents.find(a => a.id === 'deepseek-harness')!;
    const stages: string[] = [];
    const resolvedModels: string[] = [];
    let staleCount = 0;
    let threadId = '';

    await runAcpAdapter({
      agentDef: { ...dshDef, acpArgs: [okScript], acpFallbacks: [] },
      bin: process.execPath,
      cwd: tempDir,
      prompt: 'continue',
      threadId: 'stale-acp-session',
      permissionMode: 'auto',
      mcpServers: [],
      signal: new AbortController().signal,
      callbacks: {
        onStatus: async () => {},
        onThreadId: async id => { threadId = id; },
        onModelResolved: async id => { resolvedModels.push(id); },
        onStage: async stage => { stages.push(stage); },
        onStaleResume: async () => { staleCount += 1; },
        onReasoningDelta: async () => {},
        onReasoningComplete: async () => {},
        onPlanUpdate: async () => {},
        onUsageUpdate: async () => {},
        onMessageDelta: async () => {},
        onMessageComplete: async () => {},
        onToolStart: async () => {},
        onToolFinish: async () => {},
        onApproval: async () => true,
      },
    });

    assert.equal(threadId, 'acp-fresh-sess');
    assert.equal(staleCount, 1);
    assert.deepEqual(resolvedModels, ['deepseek-reasoner']);
    assert.deepEqual(stages, ['spawn', 'initialize', 'session', 'turn', 'finalize']);

    const failStages: string[] = [];
    await assert.rejects(() => runAcpAdapter({
      agentDef: { ...dshDef, acpArgs: [failInitScript], acpFallbacks: [] },
      bin: process.execPath,
      cwd: tempDir,
      prompt: 'hello',
      permissionMode: 'auto',
      mcpServers: [],
      signal: new AbortController().signal,
      callbacks: {
        onStatus: async () => {},
        onThreadId: async () => {},
        onStage: async stage => { failStages.push(stage); },
        onReasoningDelta: async () => {},
        onReasoningComplete: async () => {},
        onPlanUpdate: async () => {},
        onUsageUpdate: async () => {},
        onMessageDelta: async () => {},
        onMessageComplete: async () => {},
        onToolStart: async () => {},
        onToolFinish: async () => {},
        onApproval: async () => true,
      },
    }), /ACP handshake rejected/i);
    assert.deepEqual(failStages, ['spawn', 'initialize']);

    // Non-stale session/load failures (e.g. HTTP 401 auth rejection) must never flag resumed_from_stale.
    const authLoadFailScript = path.join(tempDir, 'acp-telemetry-auth-load.mjs');
    await writeFile(
      authLoadFailScript,
      `import readline from 'node:readline';
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (msg.method === 'session/load') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'HTTP 401 Unauthorized during resume' } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'HTTP 401 Unauthorized during session creation' } });
  }
});
`,
      { mode: 0o755 },
    );
    let nonStaleCount = 0;
    await assert.rejects(() => runAcpAdapter({
      agentDef: { ...dshDef, acpArgs: [authLoadFailScript], acpFallbacks: [] },
      bin: process.execPath,
      cwd: tempDir,
      prompt: 'continue',
      threadId: 'auth-rejected-session',
      permissionMode: 'auto',
      mcpServers: [],
      signal: new AbortController().signal,
      callbacks: {
        onStatus: async () => {},
        onThreadId: async () => {},
        onStaleResume: async () => { nonStaleCount += 1; },
        onReasoningDelta: async () => {},
        onReasoningComplete: async () => {},
        onPlanUpdate: async () => {},
        onUsageUpdate: async () => {},
        onMessageDelta: async () => {},
        onMessageComplete: async () => {},
        onToolStart: async () => {},
        onToolFinish: async () => {},
        onApproval: async () => true,
      },
    }), /401 Unauthorized during session creation/i);
    assert.equal(nonStaleCount, 0);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('runAcpAdapter resets prompt idle timeout on streaming activity and times out when truly silent', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'acp-idle-test-'));
  const scriptPath = path.join(dir, 'fake-acp.mjs');
  await writeFile(scriptPath, `
import readline from 'node:readline';
const mode = process.env.FAKE_ACP_MODE || 'active';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { agentCapabilities: {} } }) + '\\n');
  } else if (msg.method === 'session/new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } }) + '\\n');
  } else if (msg.method === 'session/prompt') {
    if (mode === 'active') {
      let ticks = 0;
      const iv = setInterval(() => {
        ticks += 1;
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          method: 'session/update',
          params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'tick ' + ticks + ' ' } } },
        }) + '\\n');
        if (ticks >= 4) {
          clearInterval(iv);
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\\n');
        }
      }, 60);
    } else if (mode === 'long_tool' || mode === 'long_tool_then_silent') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { update: { sessionUpdate: 'tool_call', toolCallId: 'tc-long-1', name: 'bash', status: 'in_progress', rawInput: { command: 'npm ci' } } },
      }) + '\\n');
      setTimeout(() => {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          method: 'session/update',
          params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-long-1', name: 'bash', status: 'completed', rawOutput: { exitCode: 0, output: 'done' } } },
        }) + '\\n');
        if (mode === 'long_tool') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\\n');
        }
        // In 'long_tool_then_silent', stay silent after tool finishes so idle timeout fires.
      }, 220);
    }
    // In 'silent' mode, never respond so idle timeout fires.
  }
});
`);

  const noopCallbacks = {
    onThreadId: () => {},
    onStatus: () => {},
    onReasoningDelta: () => {},
    onReasoningComplete: () => {},
    onMessageDelta: () => {},
    onMessageComplete: () => {},
    onToolStarted: () => {},
    onToolUpdated: () => {},
    onToolFinished: () => {},
    onPlanUpdate: () => {},
    onUsageUpdate: () => {},
    onApprovalRequest: async () => true,
  };
  const agentDef: any = { id: 'hermes', label: 'Hermes', acpArgs: [scriptPath] };

  try {
    // 1. Active session runs ~240ms > 130ms idleTimeoutMs without timing out because updates keep resetting the idle timer.
    process.env.FAKE_ACP_MODE = 'active';
    let received = '';
    await runAcpAdapter({
      agentDef,
      bin: process.execPath,
      cwd: dir,
      prompt: 'Build game',
      permissionMode: 'auto',
      mcpServers: [],
      promptIdleTimeoutMs: 130,
      promptMaxTimeoutMs: 2000,
      signal: new AbortController().signal,
      callbacks: { ...noopCallbacks, onMessageDelta: (_id, delta) => { received += delta; } },
    });
    assert.match(received, /tick 4/);

    // 2. Truly silent session times out cleanly after promptIdleTimeoutMs.
    process.env.FAKE_ACP_MODE = 'silent';
    await assert.rejects(
      runAcpAdapter({
        agentDef,
        bin: process.execPath,
        cwd: dir,
        prompt: 'Hang forever',
        permissionMode: 'auto',
        mcpServers: [],
        promptIdleTimeoutMs: 100,
        promptMaxTimeoutMs: 2000,
        signal: new AbortController().signal,
        callbacks: noopCallbacks,
      }),
      /timed out \(no activity\)/,
    );

    // 3. Hard max ceiling still terminates an endlessly streaming loop at promptMaxTimeoutMs.
    process.env.FAKE_ACP_MODE = 'active';
    await assert.rejects(
      runAcpAdapter({
        agentDef,
        bin: process.execPath,
        cwd: dir,
        prompt: 'Stream past ceiling',
        permissionMode: 'auto',
        mcpServers: [],
        promptIdleTimeoutMs: 130,
        promptMaxTimeoutMs: 150,
        signal: new AbortController().signal,
        callbacks: noopCallbacks,
      }),
      /ACP "session\/prompt" timed out$/,
    );

    // 4. Long silent single tool call pauses the idle timer and completes cleanly without aborting.
    process.env.FAKE_ACP_MODE = 'long_tool';
    let finishedToolStatus = '';
    await runAcpAdapter({
      agentDef,
      bin: process.execPath,
      cwd: dir,
      prompt: 'Run long build',
      permissionMode: 'auto',
      mcpServers: [],
      promptIdleTimeoutMs: 100,
      promptMaxTimeoutMs: 2000,
      signal: new AbortController().signal,
      callbacks: { ...noopCallbacks, onToolFinished: ev => { finishedToolStatus = ev.status; } },
    });
    assert.equal(finishedToolStatus, 'completed');

    // 5. After a long tool finishes, the idle timer resumes and catches subsequent silence.
    process.env.FAKE_ACP_MODE = 'long_tool_then_silent';
    await assert.rejects(
      runAcpAdapter({
        agentDef,
        bin: process.execPath,
        cwd: dir,
        prompt: 'Hang after tool completes',
        permissionMode: 'auto',
        mcpServers: [],
        promptIdleTimeoutMs: 100,
        promptMaxTimeoutMs: 2000,
        signal: new AbortController().signal,
        callbacks: noopCallbacks,
      }),
      /timed out \(no activity\)/,
    );

    // 6. Hard max ceiling still caps a long silent tool call if it exceeds promptMaxTimeoutMs.
    process.env.FAKE_ACP_MODE = 'long_tool';
    await assert.rejects(
      runAcpAdapter({
        agentDef,
        bin: process.execPath,
        cwd: dir,
        prompt: 'Tool past ceiling',
        permissionMode: 'auto',
        mcpServers: [],
        promptIdleTimeoutMs: 100,
        promptMaxTimeoutMs: 130,
        signal: new AbortController().signal,
        callbacks: noopCallbacks,
      }),
      /ACP "session\/prompt" timed out$/,
    );
  } finally {
    delete process.env.FAKE_ACP_MODE;
    await rm(dir, { recursive: true, force: true });
  }
});

test('SuperAgentConversations Codex falls back to fresh thread/start with carried history if active writer lock persists', () => fixture(async store => {
  let resumeCalls = 0;
  let threadStartCalls = 0;
  let carriedPrompt = '';

  class LockedCodexRpc {
    private onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return { userAgent: 'codex-cli/0.120.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/resume') {
        resumeCalls += 1;
        throw new Error('thread thr-locked already has an active writer');
      }
      if (method === 'thread/start') {
        threadStartCalls += 1;
        const id = threadStartCalls === 1 ? 'thr-locked' : 'thr-fresh-fallback';
        return { thread: { id, modelProvider: 'openai', model: 'gpt-5.3-codex' } };
      }
      if (method === 'turn/start') {
        carriedPrompt = String(params?.input?.[0]?.text ?? '');
        const tid = `t-${threadStartCalls}`;
        setTimeout(() => {
          this.onNotification({ method: 'turn/completed', params: { turn: { id: tid, status: 'completed' } } });
        }, 10);
        return { turn: { id: tid } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async engine => `/usr/local/bin/${engine}`,
    rpc: LockedCodexRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await service.create({ engine: 'codex', model: 'gpt-5.3-codex', permissionMode: 'auto' });
    // Turn 1: establishes threadId = 'thr-locked' and records conversation history.
    await service.start(chat.id, {
      requestId: 'req-active-writer-turn1',
      text: 'Earlier turn context',
      model: 'gpt-5.3-codex',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1(store) });
    await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    assert.equal((await service.get(chat.id)).threadId, 'thr-locked');

    // Turn 2: thread/resume persistently fails with 'already has an active writer'; falls back to thread/start with carried history.
    await service.start(chat.id, {
      requestId: 'req-active-writer-fallback',
      text: 'Continue building',
      model: 'gpt-5.3-codex',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1(store) });

    const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    assert.equal(done.state, 'idle');
    assert.equal(done.error, undefined);
    assert.equal(resumeCalls, 6);
    assert.equal(threadStartCalls, 2);
    assert.equal(done.threadId, 'thr-fresh-fallback');
    assert.match(carriedPrompt, /<openmotion-compacted-history>/);
    assert.match(carriedPrompt, /Earlier turn context/);
  } finally {
    await service.close();
  }
}));

test('SuperAgentConversations records Codex interruption as a failure and excludes an explicit user stop', { timeout: 5_000 }, () => fixture(async store => {
  const tracked: Array<{ event: string; props: Record<string, unknown> }> = [];
  const tracking: any = {
    track(event: string, props: Record<string, unknown>) {
      tracked.push({ event, props });
    },
  };
  let mode: 'interrupted' | 'hang' = 'interrupted';

  class InterruptedCodexRpc {
    private onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return { userAgent: 'codex-cli/0.120.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start') return { thread: { id: `thr-${mode}` } };
      if (method === 'turn/start') {
        if (mode === 'interrupted') {
          setTimeout(() => {
            this.onNotification({ method: 'turn/completed', params: { turn: { id: 't-int', status: 'interrupted' } } });
          }, 15);
        }
        return { turn: { id: `t-${mode}` } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    tracking,
    resolve: async engine => `/usr/local/bin/${engine}`,
    rpc: InterruptedCodexRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    // A provider interruption is a failed turn.
    mode = 'interrupted';
    const chat1 = await service.create({ engine: 'codex', model: 'gpt-5.3-codex', permissionMode: 'auto' });
    await service.start(chat1.id, {
      requestId: 'req-codex-interrupted-1',
      text: 'Interrupted by agent',
      model: 'gpt-5.3-codex',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1(store) });
    assert.equal((await service.waitForChat(chat1.id)).state, 'failed');
    const interruptedEvent = tracked.find(e => e.event === 'super_agent_turn_result')?.props;
    assert.equal(interruptedEvent?.outcome, 'failed');
    assert.equal(interruptedEvent?.error_code, 'INTERRUPTED');
    assert.equal(interruptedEvent?.error_domain, 'client');
    assert.equal(interruptedEvent?.error_detail, 'process_interrupted');

    // 2. Explicit user cancel via stop(..., { userCancelled: true }) -> user_cancelled / user_aborted.
    mode = 'hang';
    const chat2 = await service.create({ engine: 'codex', model: 'gpt-5.3-codex', permissionMode: 'auto' });
    await service.start(chat2.id, {
      requestId: 'req-codex-user-stop-1',
      text: 'Stop by user',
      model: 'gpt-5.3-codex',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1(store) });
    await new Promise(r => setTimeout(r, 30));
    await service.stop(chat2.id, undefined, 'cancelled', { userCancelled: true });
    const turnResults = tracked.filter(e => e.event === 'super_agent_turn_result').map(e => e.props);
    assert.equal(turnResults.length, 2);
    assert.equal(turnResults[1]?.outcome, 'cancelled');
    assert.equal(turnResults[1]?.error_code, 'ABORTED');
    assert.equal(turnResults[1]?.error_domain, 'user_cancelled');
    assert.equal(turnResults[1]?.error_detail, 'user_aborted');
  } finally {
    await service.close();
  }
}));

test('Antigravity headless fallback sends long prompts over stdin and checks for an actual result', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-headless-'));
  const bin = path.join(dir, 'agy');
  try {
    await writeFile(bin, `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: agy --input-format stream-json --output-format stream-json');
} else {
  if (!args.includes('--input-format') || args.some(arg => arg.startsWith('-p='))) process.exit(1);
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { event, message } = JSON.parse(input);
  if (event !== 'user' || !message.content.startsWith('instructions\\n\\n') || message.content.length < 50000) process.exit(2);
  if (!args.includes('no-result')) console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Done' } }));
}
`, { mode: 0o755 });
    const replies: string[] = [];
    const opts = {
      bin, cwd: dir, prompt: 'x'.repeat(50000), instructions: 'instructions',
      permissionMode: 'on-request' as const, signal: new AbortController().signal,
      callbacks: {
        onStatus: () => {},
        onMessageComplete: (_id: string, text: string) => { replies.push(text); },
      } as ProviderAdapterCallbacks,
    };
    await runAgyPrintStreamAdapter(opts);
    assert.deepEqual(replies, ['Done']);
    await assert.rejects(runAgyPrintStreamAdapter({ ...opts, model: 'no-result' }), /without a final result/);

    await writeFile(bin, `#!${process.execPath}\nconsole.log('Usage: agy -p prompt');\n`, { mode: 0o755 });
    await assert.rejects(runAgyPrintStreamAdapter(opts), /supports --output-format/);

    await writeFile(bin, `#!${process.execPath}\nprocess.exitCode = 1;\n`);
    await assert.rejects(runAgyPrintStreamAdapter(opts), (error: Error) => {
      assert.match(error.message, /Update the Antigravity CLI/);
      assert.equal(superAgentErrorAttribution(error).error_detail, 'cli_incompatible');
      return true;
    });

    const missing = path.join(dir, 'missing-agy');
    await assert.rejects(runAgyPrintStreamAdapter({ ...opts, bin: missing }), { code: 'ENOENT' });
    const nonExecutable = path.join(dir, 'non-executable');
    await writeFile(nonExecutable, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
    await assert.rejects(runAgyPrintStreamAdapter({ ...opts, bin: nonExecutable }), { code: 'EACCES' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('detectIntentFromPrompt classifies standalone video briefs before audio and image-modified game builds as game', () => {
  assert.equal(detectIntentFromPrompt('A 15-second launch video for my product'), 'video');
  assert.equal(detectIntentFromPrompt('Make a music video'), 'video');
  assert.equal(detectIntentFromPrompt('Create an image-based game'), 'game');
  assert.equal(detectIntentFromPrompt('Design an image puzzle game'), 'game');
  assert.equal(detectIntentFromPrompt('Generate a cover image for a farming game'), 'image');
  assert.equal(detectIntentFromPrompt('Create a game cover image'), 'image');
  // resolveTurnChatIntent never populates neutral turns via prompt keyword regexes (OPEND-6880).
  assert.equal(resolveTurnChatIntent({ text: 'A 15-second launch video for my product' }), 'chat');
  assert.equal(resolveTurnChatIntent({ text: 'Create an image-based game' }), 'chat');
});

test('resolveSuperAgentTurnTrack and resolveTurnContextClarification drop classic-genre regex locks and map hard direct locks to forbid (OPEND-6880)', () => {
  const baseInput = {
    requestedSupportsChoiceCard: true,
    isFollowUpTurn: false,
    hasExternalHandoff: false,
    isTemplateOrRemix: false,
    hasAttachments: false,
    hasExistingArtifacts: false,
    isCoding: false,
    resolvedIntent: 'chat',
  };

  // Non-game and game prompts mentioning classic board/arcade titles stay on creative-align (L1 decides).
  for (const promptText of ['围棋文化介绍 PPT', '国际象棋比赛海报', 'sudoku strategy guide', 'snake documentary video', 'make a snake game']) {
    const track = resolveSuperAgentTurnTrack({ ...baseInput, promptText });
    assert.deepEqual(track, { interactionTrack: 'creative-align', supportsChoiceCard: true }, promptText);
    assert.equal(resolveTurnContextClarification(track), undefined, promptText);
  }

  // Client without Choice Card support (and no hard lock) resolves to no_card.
  const noCardTrack = resolveSuperAgentTurnTrack({ ...baseInput, requestedSupportsChoiceCard: false, promptText: 'Make a cozy game' });
  assert.equal(noCardTrack.lockReason, 'client_no_choice_card');
  assert.equal(resolveTurnContextClarification(noCardTrack), 'no_card');

  // Explicit direct, failFastOnApproval, template/remix, reference URL, and explicit coding all map to forbid.
  for (const override of [
    { requestedTrack: 'direct' as const },
    { failFastOnApproval: true },
    { chatInteractionTrack: 'direct' as const },
    { isTemplateOrRemix: true },
    { hasExternalHandoff: true },
    { promptText: 'Clone https://example.com/landing' },
    { isCoding: true },
    { mode: 'audio' },
  ]) {
    const track = resolveSuperAgentTurnTrack({ ...baseInput, promptText: 'Build something', ...override });
    assert.equal(track.interactionTrack, 'direct');
    assert.equal(track.supportsChoiceCard, false);
    assert.equal(resolveTurnContextClarification(track), 'forbid');
  }
});
