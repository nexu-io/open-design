import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startAgentBridge } from '../gateway/agent-bridge.ts';
import { renderStandaloneBridgeScript } from '../gateway/agent-bridge-script.ts';
import { agentRuntimesFor } from '../gateway/agent-runtimes.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import {
  buildIsolatedCodexConfigToml,
  evaluateCodexAutoApproval,
  isTransientCodexRoutingError,
  prepareManagedCodexHome,
  sanitizeAssistantHostPaths,
} from '../gateway/super-agent-codex.ts';
import { buildResourceContextManifest, UPLOAD_TEXT_EXCERPT_MAX_BYTES } from '../gateway/super-agent-resources.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { execute, pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { startServer } from '../server.ts';
import { AGENT_RUNTIMES_API } from '../shared/agent-runtimes.ts';
import { SUPER_AGENT_API } from '../shared/super-agent.ts';
import { fixture, pollUntil } from './fixtures.ts';

function fakePosixUserPath(user: string, ...segments: string[]): string {
  return path.posix.join('/', 'Users', user, ...segments);
}

function fakeLinuxHomePath(user: string, ...segments: string[]): string {
  return path.posix.join('/', 'home', user, ...segments);
}

function fakeWindowsUserPath(drive: string, user: string, ...segments: string[]): string {
  return [ `${drive}:`, 'Users', user, ...segments ].join('\\');
}

function createPhase1(store: any) {
  return new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
}

async function generateTestMedia(directory: string, filename: string, input: string[], output: string[] = []): Promise<string> {
  const file = path.join(directory, filename);
  const res = await execute(verificationBinaries().ffmpeg, ['-v', 'error', ...input, ...output, '-y', file], directory, 20_000);
  assert.equal(res.code, 0, res.stderr);
  return file;
}

// ---------------------------------------------------------------------------
// 1. Managed isolated CODEX_HOME (P0-4)
// ---------------------------------------------------------------------------

test('prepareManagedCodexHome symlinks auth.json, preserves provider routing, excludes host memories/plugins/notify, and honors OPENMOTION_PRESERVE_CODEX_HOME', async () => {
  const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'om-codex-home-test-'));
  try {
    const hostCodexHome = path.join(tmpBase, 'host-codex');
    const superAgentRoot = path.join(tmpBase, 'workspace', 'super-agent');
    await mkdir(path.join(hostCodexHome, 'memories'), { recursive: true });
    await mkdir(path.join(hostCodexHome, 'plugins'), { recursive: true });
    await mkdir(path.join(hostCodexHome, 'skills'), { recursive: true });
    await writeFile(path.join(hostCodexHome, 'auth.json'), JSON.stringify({ access_token: 'test-token' }), 'utf8');
    await writeFile(path.join(hostCodexHome, 'AGENTS.md'), 'Personal host instructions that must not leak', 'utf8');
    await writeFile(path.join(hostCodexHome, 'memories', 'secret.md'), 'Private memory', 'utf8');
    await writeFile(path.join(hostCodexHome, 'plugins', 'evil.json'), '{}', 'utf8');
    await writeFile(path.join(hostCodexHome, 'custom-catalog.json'), '{"models":[]}', 'utf8');
    const notifyScript = fakePosixUserPath('alice', 'notify.sh');
    await writeFile(
      path.join(hostCodexHome, 'config.toml'),
      [
        'openai_base_url = "https://magpie.internal/v1"',
        'model_catalog_json = "custom-catalog.json"',
        'model_provider = "magpie"',
        'model = "gpt-5.4"',
        'notify = [',
        '  "bash",',
        `  ${JSON.stringify(notifyScript)}`,
        ']',
        'instructions = """',
        'Personal multi-line instructions',
        '"""',
        '',
        '[model_providers.magpie]',
        'name = "Magpie Gateway"',
        'base_url = "https://magpie.internal/v1"',
        'wire_api = "responses"',
        '',
        '[model_providers.magpie.http_headers]',
        'X-Client = "openmotion-test"',
        '',
        '[mcp_servers.personal_calendar]',
        'command = "npx"',
        'args = ["-y", "personal-calendar-mcp"]',
        '',
        '[plugins.personal_plugin]',
        'enabled = true',
        '',
        '[features]',
        'computer_use = true',
        'memories = true',
        'plugins = true',
      ].join('\n'),
      'utf8',
    );

    const managedDir = await prepareManagedCodexHome({
      superAgentRoot,
      hostCodexHome,
      env: {},
    });
    assert.ok(managedDir, 'expected managed CODEX_HOME directory');
    assert.equal(managedDir, path.join(superAgentRoot, 'codex-home'));

    // auth.json is symlinked (or copied on platforms without symlink rights)
    const authStat = await lstat(path.join(managedDir, 'auth.json'));
    assert.ok(authStat.isSymbolicLink() || authStat.isFile());
    if (authStat.isSymbolicLink()) {
      const linkTarget = await readlink(path.join(managedDir, 'auth.json'));
      assert.equal(path.resolve(managedDir, linkTarget), path.resolve(hostCodexHome, 'auth.json'));
    }

    // Host memories, AGENTS.md, plugins, and skills are NOT copied or symlinked
    for (const forbidden of ['memories', 'AGENTS.md', 'plugins', 'skills']) {
      await assert.rejects(() => lstat(path.join(managedDir, forbidden)), { code: 'ENOENT' });
    }

    const generatedConfig = await readFile(path.join(managedDir, 'config.toml'), 'utf8');
    // Preserved routing and provider keys
    assert.match(generatedConfig, /openai_base_url = "https:\/\/magpie\.internal\/v1"/);
    assert.match(generatedConfig, /model_provider = "magpie"/);
    assert.ok(
      generatedConfig.includes(path.resolve(hostCodexHome, 'custom-catalog.json').replace(/\\/g, '\\\\')),
      'relative model_catalog_json must resolve against host CODEX_HOME',
    );
    assert.match(generatedConfig, /\[model_providers\.magpie\]/);
    assert.match(generatedConfig, /base_url = "https:\/\/magpie\.internal\/v1"/);
    assert.match(generatedConfig, /\[model_providers\.magpie\.http_headers\]/);
    assert.match(generatedConfig, /X-Client = "openmotion-test"/);

    // Stripped personal notify, instructions, MCP servers, and plugins
    assert.equal(generatedConfig.includes('notify'), false);
    assert.equal(generatedConfig.includes('Personal multi-line instructions'), false);
    assert.equal(generatedConfig.includes('personal_calendar'), false);
    assert.equal(generatedConfig.includes('personal_plugin'), false);

    // Explicitly disabled CUA, browser, memory, and plugin features
    assert.match(generatedConfig, /\[features\]/);
    assert.match(generatedConfig, /computer_use = false/);
    assert.match(generatedConfig, /memories = false/);
    assert.match(generatedConfig, /plugins = false/);
    assert.match(generatedConfig, /browser_use = false/);
    assert.match(generatedConfig, /view_image = true/);

    // Explicit env override preserves host CODEX_HOME without generating isolated override
    const preserved = await prepareManagedCodexHome({
      superAgentRoot,
      hostCodexHome,
      env: { OPENMOTION_PRESERVE_CODEX_HOME: '1' },
    });
    assert.equal(preserved, undefined);

    // Clean config generation works even when host config.toml is missing
    const minimalConfig = buildIsolatedCodexConfigToml(null);
    assert.match(minimalConfig, /computer_use = false/);
    assert.match(minimalConfig, /memories = false/);
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
});

test('buildIsolatedCodexConfigToml preserves profile-based provider routing, resolves relative profile catalogs, and strips unsafe profile keys', async () => {
  const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'om-codex-profile-test-'));
  try {
    const hostCodexHome = path.join(tmpBase, 'host-codex');
    const profileNotify = fakePosixUserPath('alice', 'profile-notify.sh');
    const hostToml = [
      'profile = "work" # company gateway profile',
      '',
      '[profiles.work]',
      'model_provider = "magpie"',
      'model = "gpt-5.4"',
      'model_catalog_json = "profiles/work-catalog.json"',
      'model_reasoning_effort = "high"',
      'approval_policy = "never"',
      'sandbox_mode = "danger-full-access"',
      'notify = [',
      '  "bash",',
      `  ${JSON.stringify(profileNotify)}`,
      ']',
      'instructions = """',
      'Private profile instructions',
      '"""',
      '',
      '[profiles.work.features]',
      'computer_use = true',
      'memories = true',
      'plugins = true',
      '',
      '[profiles.work.mcp_servers.private_notes]',
      'command = "npx"',
      '',
      '[profiles.personal]',
      'model_provider = "personal_gw"',
      'model = "gpt-4.1"',
      '',
      '[model_providers.magpie]',
      'name = "Magpie Gateway"',
      'base_url = "https://magpie.internal/v1"',
      'wire_api = "responses"',
    ].join('\n');

    const isolated = buildIsolatedCodexConfigToml(hostToml, hostCodexHome);
    assert.match(isolated, /profile = "work"/);
    assert.match(isolated, /\[profiles\.work\]/);
    assert.match(isolated, /model_provider = "magpie"/);
    assert.match(isolated, /model = "gpt-5\.4"/);
    assert.match(isolated, /model_reasoning_effort = "high"/);
    assert.ok(
      isolated.includes(path.resolve(hostCodexHome, 'profiles/work-catalog.json').replace(/\\/g, '\\\\')),
      'relative model_catalog_json inside profile must resolve against host CODEX_HOME',
    );
    assert.match(isolated, /\[model_providers\.magpie\]/);
    assert.match(isolated, /computer_use = false/);
    assert.match(isolated, /memories = false/);

    // Unsafe keys, profile subtables, and unreferenced profiles must be stripped
    assert.equal(isolated.includes('approval_policy'), false);
    assert.equal(isolated.includes('sandbox_mode'), false);
    assert.equal(isolated.includes('notify'), false);
    assert.equal(isolated.includes('Private profile instructions'), false);
    assert.equal(isolated.includes('[profiles.work.features]'), false);
    assert.equal(isolated.includes('private_notes'), false);
    assert.equal(isolated.includes('personal_gw'), false);
    assert.equal(isolated.includes('[profiles.personal]'), false);

    // Dotted inline profile routing with quoted profile name also works
    const dottedToml = [
      'profile = "team.eu"',
      'profiles."team.eu".model_provider = "eu_gw"',
      'profiles."team.eu".model_catalog_json = "eu-catalog.json"',
      'profiles."team.eu".notify = ["echo", "nope"]',
      '[model_providers.eu_gw]',
      'base_url = "https://eu.example/v1"',
    ].join('\n');
    const dottedIsolated = buildIsolatedCodexConfigToml(dottedToml, hostCodexHome);
    assert.match(dottedIsolated, /profile = "team\.eu"/);
    assert.match(dottedIsolated, /\[profiles\."team\.eu"\]/);
    assert.match(dottedIsolated, /model_provider = "eu_gw"/);
    assert.ok(dottedIsolated.includes(path.resolve(hostCodexHome, 'eu-catalog.json').replace(/\\/g, '\\\\')));
    assert.equal(dottedIsolated.includes('notify'), false);

    // A profile whose keys are all unsafe must not leave a dangling top-level `profile = ...`
    const unsafeOnlyToml = [
      'profile = "unsafe"',
      '[profiles.unsafe]',
      'approval_policy = "never"',
      'sandbox_mode = "danger-full-access"',
    ].join('\n');
    const unsafeOnlyIsolated = buildIsolatedCodexConfigToml(unsafeOnlyToml, hostCodexHome);
    assert.equal(unsafeOnlyIsolated.includes('profile = "unsafe"'), false);
    assert.equal(unsafeOnlyIsolated.includes('[profiles.unsafe]'), false);
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
});

test('SuperAgentConversations injects managed isolated CODEX_HOME when launching Codex app-server', () => fixture(async store => {
  const hostCodexHome = path.join(store.directory, 'mock-host-codex');
  await mkdir(hostCodexHome, { recursive: true });
  await writeFile(path.join(hostCodexHome, 'auth.json'), '{"token":"ok"}', 'utf8');
  await writeFile(path.join(hostCodexHome, 'config.toml'), 'openai_base_url = "https://proxy.example/v1"\n', 'utf8');

  let capturedCodexHome: string | undefined;
  class EnvCapturingRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, _onError: (e: Error) => void, _args?: string[], spawnOptions?: any) {
      this.onNotification = onNotification;
      capturedCodexHome = spawnOptions?.env?.CODEX_HOME;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thr-iso-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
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
    rpc: EnvCapturingRpc as unknown as typeof AssetAgentRpc,
    hostCodexHome,
  });

  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-iso-1', text: 'Hello' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => createPhase1(store),
    });
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle');
    assert.equal(capturedCodexHome, path.join(store.directory, 'super-agent', 'codex-home'));
    const cfg = await readFile(path.join(capturedCodexHome!, 'config.toml'), 'utf8');
    assert.match(cfg, /openai_base_url = "https:\/\/proxy\.example\/v1"/);
    assert.match(cfg, /computer_use = false/);
  } finally {
    await service.close();
  }
}));

// ---------------------------------------------------------------------------
// 2. Tightened permissionMode === 'auto' sandbox escalation guard (P0-4)
// ---------------------------------------------------------------------------

test('evaluateCodexAutoApproval allows workspace-scoped actions and fails closed on repo, host-CLI, credential, and out-of-workspace escalations', async () => {
  const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'om-auto-guard-test-'));
  try {
    const workspaceRoot = path.join(tmpBase, 'workspace');
    const chatWorkDir = path.join(workspaceRoot, 'super-agent', 'work', 'chat-1');
    const repoRoot = path.join(tmpBase, 'openmotion-repo');
    await mkdir(chatWorkDir, { recursive: true });
    await mkdir(path.join(repoRoot, 'gateway'), { recursive: true });

    const fakeHome = fakePosixUserPath('alice');
    const ctx = { workspaceRoot, chatWorkDir, repoRoot, homeDir: fakeHome };

    // Allowed workspace-scoped commands and file changes
    assert.deepEqual(evaluateCodexAutoApproval('command', { command: 'npm test' }, ctx), { allowed: true });
    assert.deepEqual(
      evaluateCodexAutoApproval('command', { command: 'python3 -c "from pathlib import Path; Path(\'bgm.wav\').write_bytes(b\'RIFF\')"' }, ctx),
      { allowed: true },
    );
    assert.deepEqual(
      evaluateCodexAutoApproval('command', { command: `cat "${path.join(chatWorkDir, 'notes.txt')}"`, cwd: chatWorkDir }, ctx),
      { allowed: true },
    );
    assert.deepEqual(
      evaluateCodexAutoApproval('file', { grantRoot: chatWorkDir, changes: [{ path: path.join(chatWorkDir, 'out.json') }] }, ctx),
      { allowed: true },
    );

    // Blocked: external browser / GUI / desktop CLIs
    for (const cmd of [
      'ego-browser open https://example.com',
      'osascript -e \'tell application "QuickTime Player" to activate\'',
      'open -a "QuickTime Player" demo.mov',
      'screencapture /tmp/shot.png',
    ]) {
      const res = evaluateCodexAutoApproval('command', { command: cmd }, ctx);
      assert.equal(res.allowed, false, `expected blocked CLI: ${cmd}`);
    }

    // Blocked: personal ~/.agents/skills, ~/.codex/memories, and managed codex-home
    for (const cmd of [
      'ls ~/.agents/skills',
      `cat ${fakePosixUserPath('alice', '.codex', 'memories', 'notes.md')}`,
      'cat "$HOME/.codex/auth.json"',
      `cat "${path.join(workspaceRoot, 'super-agent', 'codex-home', 'auth.json')}"`,
      `cat "${path.join(workspaceRoot, 'account', 'session.json')}"`,
    ]) {
      const res = evaluateCodexAutoApproval('command', { command: cmd }, ctx);
      assert.equal(res.allowed, false, `expected blocked sensitive path: ${cmd}`);
    }

    // Blocked: reading or modifying OpenMotion source repository internals
    const repoRead = evaluateCodexAutoApproval('command', { command: `cat "${path.join(repoRoot, 'gateway', 'super-agent.ts')}"` }, ctx);
    assert.equal(repoRead.allowed, false);
    assert.match(repoRead.reason, /repository internals/i);

    const repoWrite = evaluateCodexAutoApproval('file', { changes: [{ path: path.join(repoRoot, 'gateway', 'super-agent.ts') }] }, ctx);
    assert.equal(repoWrite.allowed, false);

    // Blocked: writes or commands outside the workspace
    for (const badParams of [
      { command: 'echo oops > /tmp/outside-workspace.txt' },
      { command: 'cd /etc && ls' },
      { command: 'cat ../../../../etc/passwd' },
      { command: 'echo safe', cwd: '/tmp' },
      { command: 'ls', additionalPermissions: { fileSystem: { write: ['/tmp/escaped'] } } },
      { command: '' },
    ]) {
      const res = evaluateCodexAutoApproval('command', badParams, ctx);
      assert.equal(res.allowed, false, `expected blocked command params: ${JSON.stringify(badParams)}`);
    }

    // Blocked: out-of-workspace fileChange or opaque fileChange with no paths (fail-closed)
    assert.equal(evaluateCodexAutoApproval('file', { grantRoot: '/tmp/outside' }, ctx).allowed, false);
    assert.equal(evaluateCodexAutoApproval('file', {}, ctx).allowed, false);
    assert.equal(
      evaluateCodexAutoApproval('file', {}, { ...ctx, itemFiles: [path.join(repoRoot, 'server.ts')] }).allowed,
      false,
    );
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
});

test('SuperAgentConversations declines out-of-workspace and host-CLI escalations under permissionMode=auto while accepting workspace commands', () => fixture(async store => {
  const decisions = new Map<number, string>();

  class EscalationRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thr-esc-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          // 1. Blocked host browser CLI
          this.onNotification({
            id: 301,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'cmd-1', command: 'ego-browser open https://example.com' },
          });
          // 2. Blocked repo internals fileChange (tracked via item/started)
          this.onNotification({
            method: 'item/started',
            params: {
              item: {
                id: 'fc-1',
                type: 'fileChange',
                changes: [{ path: path.join(pluginRoot, 'gateway', 'super-agent.ts'), kind: 'update' }],
              },
            },
          });
          this.onNotification({
            id: 302,
            method: 'item/fileChange/requestApproval',
            params: { itemId: 'fc-1' },
          });
          // 3. Allowed workspace-scoped command
          this.onNotification({
            id: 303,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'cmd-2', command: 'node -e "console.log(123)"' },
          });
        });
        return { turn: { id: 'turn-esc-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (typeof payload.id === 'number') {
        decisions.set(payload.id, payload.result?.decision);
      }
      if (decisions.size === 3) {
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-esc-1', status: 'completed' } } });
        });
      }
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: EscalationRpc as unknown as typeof AssetAgentRpc,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-esc-1', text: 'Run checks' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => createPhase1(store),
    });
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle');
    assert.equal(decisions.get(301), 'decline', 'ego-browser CLI must be declined in auto mode');
    assert.equal(decisions.get(302), 'decline', 'repo-internals fileChange must be declined in auto mode');
    assert.equal(decisions.get(303), 'accept', 'workspace-scoped command must be accepted in auto mode');
    assert.equal(done.lastTurnDiagnostics?.blockedEscalations?.length, 2);
    assert.ok(done.messages.some(m => m.role === 'tool' && m.toolEvent?.status === 'failed' && /ego-browser/i.test(m.toolEvent.summary ?? '')));
  } finally {
    await service.close();
  }
}));

// ---------------------------------------------------------------------------
// 3. Output OS-path leak redaction (P0-4)
// ---------------------------------------------------------------------------

test('sanitizeAssistantHostPaths rewrites workspace preview/export paths to /motion-api URLs, strips arbitrary host paths, and preserves fenced code blocks', () => {
  const storeDir = fakePosixUserPath('alice', '.openmotion');
  const workingDir = fakePosixUserPath('alice', 'projects', 'demo-app');
  const codeBlockPath = fakePosixUserPath('alice', 'should-stay-untouched-in-code-block.ts');
  const publicDocUrl = `https://example.com${fakePosixUserPath('guide', 'index.html')}`;
  const assetId = '11111111-1111-4111-8111-111111111111';
  const versionId = '22222222-2222-4222-8222-222222222222';
  const exportId = '33333333-3333-4333-8333-333333333333';
  const uploadId = '44444444-4444-4444-8444-444444444444';

  const linuxReportPath = fakeLinuxHomePath('bob', 'Desktop', 'report.pdf');
  const winSummaryPath = fakeWindowsUserPath('C', 'alice', 'Documents', 'summary.docx');
  const winShotPath = fakeWindowsUserPath('C', 'alice', 'temp', 'shot.png');

  const raw = [
    `Generated image: [Hero Preview](${storeDir}/asset-library/files/${assetId}/${versionId}/media.png)`,
    `Exported MP4: [Download MP4](file://${storeDir}/exports/${exportId}.mp4)`,
    `Uploaded file: ${storeDir}/super-agent/uploads/${uploadId}/brief.md`,
    `Edited file \`${workingDir}/src/App.tsx:42\` and saved ${linuxReportPath}.`,
    `Windows path: [Report](${winSummaryPath}) and bare ${winShotPath}.`,
    `Keep public URL intact: ${publicDocUrl}`,
    '```ts',
    `const exampleHostPath = ${JSON.stringify(codeBlockPath)};`,
    '```',
  ].join('\n');

  const sanitized = sanitizeAssistantHostPaths(raw, { storeDir, workingDir });

  assert.ok(sanitized.includes(`[Hero Preview](/motion-api/assets/${assetId}/versions/${versionId}/file)`));
  assert.ok(sanitized.includes(`[Download MP4](/motion-api/exports/${exportId}/file)`));
  assert.ok(sanitized.includes(`/motion-api/super-agent/uploads/${uploadId}`));
  assert.ok(sanitized.includes('`src/App.tsx:42`'));
  assert.ok(sanitized.includes('saved report.pdf.'));
  assert.ok(sanitized.includes('Windows path: Report and bare shot.png.'));
  assert.ok(sanitized.includes(publicDocUrl));
  assert.ok(sanitized.includes(`const exampleHostPath = ${JSON.stringify(codeBlockPath)};`));
  // Ensure no leaked host prefixes outside the fenced code block (excluding preserved https:// URL)
  const outsideFence = sanitized.split('```ts')[0].replace(publicDocUrl, '');
  const posixUsersPrefix = `${path.posix.join('/', 'Users')}/`;
  assert.equal(outsideFence.includes(posixUsersPrefix), false, `unexpected host path leak in prose:\n${outsideFence}`);
  assert.equal(/\/home\/|C:\\Users\\/i.test(outsideFence), false, `unexpected host path leak in prose:\n${outsideFence}`);
});

test('sanitizeAssistantHostPaths sanitizes markdown link labels independently of href, nested image-in-link syntax, and emphasis-wrapped host paths', () => {
  const storeDir = fakePosixUserPath('alice', '.openmotion');
  const workingDir = fakePosixUserPath('alice', 'projects', 'demo-app');
  const hostShot = fakePosixUserPath('alice', 'shot.png');
  const hostDoc = fakePosixUserPath('alice', 'doc.pdf');
  const hostImg = fakePosixUserPath('alice', 'x.png');
  const assetId = '11111111-1111-4111-8111-111111111111';
  const versionId = '22222222-2222-4222-8222-222222222222';
  const exportId = '33333333-3333-4333-8333-333333333333';
  const assetDiskPath = `${storeDir}/asset-library/files/${assetId}/${versionId}/media.png`;
  const apiAssetUrl = `/motion-api/assets/${assetId}/versions/${versionId}/file`;

  // Link labels with already-rewritten API href or relative href
  assert.equal(
    sanitizeAssistantHostPaths(`[see ${hostImg}](${apiAssetUrl})`, { storeDir, workingDir }),
    `[see x.png](${apiAssetUrl})`,
  );
  assert.equal(
    sanitizeAssistantHostPaths(`[${hostImg}](${apiAssetUrl})`, { storeDir, workingDir }),
    `[x.png](${apiAssetUrl})`,
  );
  assert.equal(
    sanitizeAssistantHostPaths(`[see ${hostImg}](relative/doc.md)`, { storeDir, workingDir }),
    '[see x.png](relative/doc.md)',
  );
  assert.equal(
    sanitizeAssistantHostPaths(`![see ${hostImg}](${apiAssetUrl})`, { storeDir, workingDir }),
    `![see x.png](${apiAssetUrl})`,
  );

  // Nested image-in-link combinations
  assert.equal(
    sanitizeAssistantHostPaths(`[![shot](${hostShot})](${hostShot})`, { storeDir, workingDir }),
    'shot',
  );
  assert.equal(
    sanitizeAssistantHostPaths(`[![shot](${hostShot})](${apiAssetUrl})`, { storeDir, workingDir }),
    `[shot](${apiAssetUrl})`,
  );
  assert.equal(
    sanitizeAssistantHostPaths(`[![shot](${assetDiskPath})](${assetDiskPath})`, { storeDir, workingDir }),
    `[![shot](${apiAssetUrl})](${apiAssetUrl})`,
  );
  assert.equal(
    sanitizeAssistantHostPaths(`[![see ${hostShot}](${apiAssetUrl})](${hostDoc})`, { storeDir, workingDir }),
    `![see shot.png](${apiAssetUrl})`,
  );

  // Emphasis-wrapped bare host paths (bold / italic / underscore / Windows / workspace API URLs)
  const winEmphasisShot = fakeWindowsUserPath('C', 'alice', 'shot.png');
  const emphasisRaw = [
    `Bold **${hostImg}** and italic *${hostImg}* and underscore _${hostImg}_ and double __${hostImg}__.`,
    `Export **${storeDir}/exports/${exportId}.mp4** and asset _${assetDiskPath}_.`,
    `Source **${workingDir}/src/App.tsx:42** and Windows **${winEmphasisShot}**.`,
  ].join('\n');
  const emphasisSanitized = sanitizeAssistantHostPaths(emphasisRaw, { storeDir, workingDir });
  assert.ok(emphasisSanitized.includes('Bold **x.png** and italic *x.png* and underscore _x.png_ and double __x.png__.'));
  assert.ok(emphasisSanitized.includes(`Export **/motion-api/exports/${exportId}/file** and asset _${apiAssetUrl}_.`));
  assert.ok(emphasisSanitized.includes('Source **src/App.tsx:42** and Windows **shot.png**.'));
  const posixUsersPrefix = `${path.posix.join('/', 'Users')}/`;
  assert.equal(emphasisSanitized.includes(posixUsersPrefix), false);
  assert.equal(/C:\\Users\\/i.test(emphasisSanitized), false);
});

test('SuperAgentConversations sanitizes leaked host paths on saved assistant messages without corrupting streamed deltas', () => fixture(async store => {
  const assetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const versionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const diskAsset = path.join(store.directory, 'asset-library', 'files', assetId, versionId, 'media.png');
  const secretUserRoot = fakePosixUserPath('secretuser');
  const secretNotesPath = fakePosixUserPath('secretuser', 'Desktop', 'notes.txt');

  class PathLeakRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thr-leak-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          // Split the path across two deltas to confirm streaming accumulation does not corrupt the rewritten URL
          const full = `Rendered [Asset](${diskAsset}) and checked ${secretNotesPath}.`;
          const splitAt = Math.floor(full.length / 2);
          this.onNotification({ method: 'item/agentMessage/delta', params: { itemId: 'msg-1', delta: full.slice(0, splitAt) } });
          this.onNotification({ method: 'item/agentMessage/delta', params: { itemId: 'msg-1', delta: full.slice(splitAt) } });
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-leak-1', status: 'completed' } } });
        });
        return { turn: { id: 'turn-leak-1' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: PathLeakRpc as unknown as typeof AssetAgentRpc,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-leak-1', text: 'Render asset' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => createPhase1(store),
    });
    const done = await service.waitForChat(chat.id);
    const assistantMsg = done.messages.find(m => m.role === 'assistant');
    assert.ok(assistantMsg);
    assert.ok(assistantMsg.text.includes(`[Asset](/motion-api/assets/${assetId}/versions/${versionId}/file)`));
    assert.ok(assistantMsg.text.includes('notes.txt.'));
    assert.equal(assistantMsg.text.includes(secretUserRoot), false);
    assert.equal(assistantMsg.text.includes(store.directory), false);
  } finally {
    await service.close();
  }
}));

// ---------------------------------------------------------------------------
// 4. Codex assets_use(action="read") compact response & non-Codex MCP preservation (P0-2 + P1-8)
// ---------------------------------------------------------------------------

test('openmotion_assets_use(action="read") returns compact previewPath metadata without base64 on Codex while keeping native image blocks on Claude MCP', () => fixture(async store => {
  const phase1 = createPhase1(store);
  const library = new AssetLibrary(store);
  const pngPath = await generateTestMedia(store.directory, 'hero-wide.png', ['-f', 'lavfi', '-i', 'color=c=teal:s=640x360'], ['-frames:v', '1']);
  const asset = await library.importFile(pngPath, { requestId: 'codex-read-img', name: 'Hero Wide' });

  let codexReadResponse: any;
  class AssetReadCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thr-read-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 401,
            method: 'item/tool/call',
            params: {
              callId: 'call-read-1',
              tool: 'openmotion_assets_use',
              arguments: { action: 'read', assetId: asset.id, versionId: asset.currentVersionId, maxEdge: 512 },
            },
          });
        });
        return { turn: { id: 'turn-read-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 401) {
        codexReadResponse = payload;
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-read-1', status: 'completed' } } });
        });
      }
    }
    close() {}
  }

  let claudeMcpReadResult: any;
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: AssetReadCodexRpc as unknown as typeof AssetAgentRpc,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const mcp = cfg.mcpServers.openmotion;
      const res = await fetch(mcp.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: mcp.headers.Authorization,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'openmotion_assets_use',
            arguments: { action: 'read', assetId: asset.id, versionId: asset.currentVersionId, maxEdge: 512 },
          },
        }),
      });
      claudeMcpReadResult = await res.json();
      await onEvent({ type: 'result', subtype: 'success', result: 'Inspected via MCP.' });
    },
  });

  try {
    // 1. Codex dynamic tool channel: compact metadata + previewPath + view_image hint, NO base64 blob
    const codexChat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(codexChat.id, { requestId: 'req-read-codex', text: 'Inspect hero image' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    await service.waitForChat(codexChat.id);

    assert.equal(codexReadResponse?.result?.success, true);
    const items = codexReadResponse.result.contentItems;
    assert.equal(items.length, 1);
    assert.equal(items[0].type, 'inputText');
    assert.equal(JSON.stringify(items).includes('data:image/'), false, 'must never dump data:image base64 into Codex DynamicToolCall');
    const parsed = JSON.parse(items[0].text);
    assert.ok(typeof parsed.previewPath === 'string' && parsed.previewPath.endsWith('.png'));
    assert.ok(typeof parsed.filePath === 'string' && parsed.filePath.includes('asset-library'));
    assert.equal((await stat(parsed.previewPath)).isFile(), true);
    assert.equal(parsed.previews[0].width, 512);
    assert.match(parsed.viewImageHint, /view_image/);

    // 2. Claude MCP channel: native MCP image block remains intact
    const claudeChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(claudeChat.id, { requestId: 'req-read-claude', text: 'Inspect hero image' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    await service.waitForChat(claudeChat.id);

    assert.equal(claudeMcpReadResult?.result?.isError, false);
    assert.ok(
      claudeMcpReadResult?.result?.content?.some((item: any) => item.type === 'image' && item.mimeType === 'image/png' && typeof item.data === 'string'),
      'standard MCP channel must retain native image content blocks',
    );
  } finally {
    await service.close();
  }
}));

test('openmotion_assets_use(action="read") keeps inputImage content items on bridged Codex runtimes where server previewPath is not local', () => fixture(async store => {
  const library = new AssetLibrary(store);
  const pngPath = await generateTestMedia(store.directory, 'bridge-hero.png', ['-f', 'lavfi', '-i', 'color=c=orange:s=320x180'], ['-frames:v', '1']);
  const asset = await library.importFile(pngPath, { requestId: 'codex-bridge-read-img', name: 'Bridge Hero' });

  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  const bridgeConfigDir = path.join(store.directory, 'bridge-read-config');
  await mkdir(bridgeConfigDir, { recursive: true });

  let bridgeReadResponse: any;
  class BridgeReadCodexRpc {
    onMessage: (msg: any) => Promise<void> | void;
    constructor(_bin: string, _cwd: string, onMessage: (msg: any) => void) {
      this.onMessage = onMessage;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'bridge-read-thr-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          void this.onMessage({
            id: 801,
            method: 'item/tool/call',
            params: {
              callId: 'bridge-call-read-1',
              tool: 'openmotion_assets_use',
              arguments: { action: 'read', assetId: asset.id, versionId: asset.currentVersionId, maxEdge: 256 },
            },
          });
        });
        return { turn: { id: 'bridge-read-turn-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 801) {
        bridgeReadResponse = payload;
        queueMicrotask(() => {
          void this.onMessage({
            method: 'turn/completed',
            params: { turn: { id: 'bridge-read-turn-1', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  let bridgeHandle: Awaited<ReturnType<typeof startAgentBridge>> | undefined;
  try {
    const tokenRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Vision Bridge Mac' }),
    });
    assert.equal(tokenRes.status, 200);
    const bundle = (await tokenRes.json()) as any;

    bridgeHandle = await startAgentBridge({
      serverUrl: origin,
      token: bundle.token,
      name: 'Vision Bridge Mac',
      configDir: bridgeConfigDir,
      hostCodexHome: path.join(store.directory, 'empty-codex-home'),
      repoRoot: pluginRoot,
      env: {},
      resolveBin: async bin => (bin === 'codex' ? '/usr/local/bin/codex' : null),
      inspectAgent: async id => ({
        id,
        label: id === 'codex' ? 'Codex' : id,
        bin: id,
        icon: id,
        website: '',
        installed: id === 'codex',
        auth: id === 'codex' ? 'signed-in' : 'unknown',
        checkedAt: new Date().toISOString(),
        models: id === 'codex' ? [{ id: 'gpt-5.4', label: 'GPT-5.4', source: 'cli' }] : [],
      }),
      rpcFactory: BridgeReadCodexRpc as unknown as typeof AssetAgentRpc,
    });

    const createChat = await fetch(`${origin}${SUPER_AGENT_API}/chats`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runtimeId: bridgeHandle.runtimeId, engine: 'codex', permissionMode: 'auto' }),
    });
    assert.equal(createChat.status, 200);
    const { conversation: createdChat } = (await createChat.json()) as any;

    const startTurn = await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}/turn`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'bridge-read-req-1',
        runtimeId: bridgeHandle.runtimeId,
        engine: 'codex',
        text: 'Inspect bridged hero image',
      }),
    });
    assert.equal(startTurn.status, 200);

    const finalChat = await pollUntil(
      async () => ((await (await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}`)).json()) as any).conversation,
      snap => snap.state === 'idle' || snap.state === 'failed',
    );

    assert.equal(finalChat.state, 'idle');
    assert.equal(bridgeReadResponse?.result?.success, true);
    const items = bridgeReadResponse?.result?.contentItems ?? [];
    assert.ok(
      items.some((item: any) => item.type === 'inputImage' && typeof item.imageUrl === 'string' && item.imageUrl.startsWith('data:image/')),
      `bridged Codex runtime must preserve inputImage bytes, got: ${JSON.stringify(items)}`,
    );
  } finally {
    await bridgeHandle?.stop();
    await agentRuntimesFor(store.directory).close();
    await running.close();
  }
}));

// ---------------------------------------------------------------------------
// 5. Multimodal Codex turn/start localImage, upload auto-import to AssetLibrary, and 24 KiB excerpt (P1-9)
// ---------------------------------------------------------------------------

test('Uploads auto-import to AssetLibrary with {assetId, versionId}, attach localImage items (capped at 8) on Codex turn/start, and expose 24 KiB text excerpt with truncation metadata', () => fixture(async store => {
  const phase1 = createPhase1(store);
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  // Upload 10 raster images (should auto-import into AssetLibrary and cap localImage attachments at 8)
  const samplePng = await readFile(
    await generateTestMedia(store.directory, 'upload-sample.png', ['-f', 'lavfi', '-i', 'color=c=purple:s=64x64'], ['-frames:v', '1']),
  );
  const uploadedImages = [];
  for (let i = 0; i < 10; i += 1) {
    const att = await service.saveUploadedFile(`photo-${i}.png`, samplePng, 'image/png');
    assert.ok(att.assetId && att.versionId, 'uploaded raster image must auto-import with assetId and versionId');
    assert.equal(att.modality, 'image');
    uploadedImages.push(att);
  }

  // Upload a legacy-style attachment without assetId/versionId in attachment payload to verify lazy enrichment + idempotency
  const sampleAudio = await readFile(
    await generateTestMedia(store.directory, 'upload-tone.wav', ['-f', 'lavfi', '-i', 'sine=duration=0.4']),
  );
  const uploadedAudio = await service.saveUploadedFile('voice.wav', sampleAudio, 'audio/wav');
  assert.ok(uploadedAudio.assetId && uploadedAudio.versionId, 'uploaded audio must auto-import with assetId and versionId');
  assert.equal(uploadedAudio.modality, 'audio');

  // Upload a 16 KiB text file (within 24 KiB -> not truncated) and a 32 KiB UTF-8 JSON file (over 24 KiB -> truncated with metadata)
  const mediumText = 'A'.repeat(16 * 1024);
  const mediumUpload = await service.saveUploadedFile('medium.txt', Buffer.from(mediumText, 'utf8'), 'text/plain');

  const largePayload = `${'{"line":"中文测试数据-0123456789"}\n'.repeat(1200)}`;
  assert.ok(Buffer.byteLength(largePayload, 'utf8') > UPLOAD_TEXT_EXCERPT_MAX_BYTES);
  const largeUpload = await service.saveUploadedFile('dataset.ndjson', Buffer.from(largePayload, 'utf8'), 'application/x-ndjson');

  // Check buildResourceContextManifest directly for 24 KiB excerpt and truncation metadata
  const manifestRaw = await buildResourceContextManifest(store, [mediumUpload, largeUpload, uploadedImages[0]]);
  const manifestJson = JSON.parse(
    manifestRaw.replace(/^<openmotion-workspace-context>\n/, '').replace(/\n<\/openmotion-workspace-context>$/, ''),
  );
  const mediumEntry = manifestJson.userAttachedResources.find((r: any) => r.id === mediumUpload.id);
  const largeEntry = manifestJson.userAttachedResources.find((r: any) => r.id === largeUpload.id);
  const imageEntry = manifestJson.userAttachedResources.find((r: any) => r.id === uploadedImages[0].id);

  assert.equal(mediumEntry.textExcerpt.length, 16 * 1024, '16 KiB upload must not be truncated at old 4 KiB cap');
  assert.equal(mediumEntry.textTruncated, undefined);

  assert.equal(largeEntry.textTruncated, true);
  assert.equal(largeEntry.totalBytes, Buffer.byteLength(largePayload, 'utf8'));
  assert.ok(largeEntry.excerptBytes > 24_000 && largeEntry.excerptBytes <= UPLOAD_TEXT_EXCERPT_MAX_BYTES);
  assert.equal(largeEntry.textExcerpt.includes('\uFFFD'), false, 'UTF-8 slicing must not split a multi-byte character');
  assert.match(largeEntry.textTruncationNote, /Read the full file/i);

  assert.equal(imageEntry.assetId, uploadedImages[0].assetId);
  assert.equal(imageEntry.versionId, uploadedImages[0].versionId);

  // Verify Codex turn/start receives { type: 'localImage', path } capped at 8 + enriched { assetId, versionId } in prompt
  let capturedTurnInput: any[] = [];
  class MultimodalRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thr-mm-1' } };
      if (method === 'turn/start') {
        capturedTurnInput = Array.isArray(params?.input) ? params.input : [];
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-mm-1', status: 'completed' } } });
        });
        return { turn: { id: 'turn-mm-1' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const codexService = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: MultimodalRpc as unknown as typeof AssetAgentRpc,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  try {
    // Strip assetId/versionId from first image attachment before calling start() to prove lazy hydration recovers it idempotently
    const strippedFirst = { ...uploadedImages[0], assetId: undefined, versionId: undefined };
    const chat = await codexService.create({ engine: 'codex', permissionMode: 'auto' });
    await codexService.start(chat.id, {
      requestId: 'req-mm-1',
      text: 'Remove background on the first photo and compare all uploaded photos',
      attachments: [strippedFirst, ...uploadedImages.slice(1), uploadedAudio, largeUpload],
    }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done = await codexService.waitForChat(chat.id);
    assert.equal(done.state, 'idle');

    assert.equal(capturedTurnInput[0]?.type, 'text');
    const localImages = capturedTurnInput.filter(item => item.type === 'localImage');
    assert.equal(localImages.length, 8, 'Codex turn/start must attach at most 8 localImage inputs');
    for (const img of localImages) {
      assert.equal(typeof img.path, 'string');
      assert.equal((await stat(img.path)).isFile(), true);
    }
    // Verify enriched assetId/versionId reached the prompt manifest on Turn 1
    assert.ok(String(capturedTurnInput[0].text).includes(uploadedImages[0].assetId!));
    assert.ok(String(capturedTurnInput[0].text).includes(uploadedImages[0].versionId!));
  } finally {
    await service.close();
    await codexService.close();
  }
}));

// ---------------------------------------------------------------------------
// 6. Pre-first-token 1x automatic retry on `workspace routing discovery failed` (P2-13)
// ---------------------------------------------------------------------------

test('Codex automatically retries once on pre-first-token workspace routing discovery failed and recovers cleanly', () => fixture(async store => {
  assert.equal(isTransientCodexRoutingError('workspace routing discovery failed'), true);
  assert.equal(isTransientCodexRoutingError(new Error('Upstream workspace routing discovery error')), true);
  assert.equal(isTransientCodexRoutingError('permission denied'), false);

  let attempts = 0;
  class RoutingFlakyRpc {
    onNotification: (msg: any) => void;
    attempt: number;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
      attempts += 1;
      this.attempt = attempts;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: `thr-route-${this.attempt}` } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          if (this.attempt === 1) {
            this.onNotification({
              method: 'turn/completed',
              params: { turn: { id: 't1', status: 'failed', error: { message: 'workspace routing discovery failed' } } },
            });
          } else {
            this.onNotification({
              method: 'item/completed',
              params: { item: { id: 'msg-ok', type: 'agentMessage', text: 'Recovered on retry.' } },
            });
            this.onNotification({
              method: 'turn/completed',
              params: { turn: { id: 't2', status: 'completed' } },
            });
          }
        });
        return { turn: { id: `t${this.attempt}` } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: RoutingFlakyRpc as unknown as typeof AssetAgentRpc,
    codexRoutingRetryDelayMs: 10,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-route-ok', text: 'Build a landing page' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => createPhase1(store),
    });
    const done = await service.waitForChat(chat.id);
    assert.equal(attempts, 2, 'must retry exactly once after pre-first-token routing discovery failure');
    assert.equal(done.state, 'idle');
    assert.equal(done.lastTurnDiagnostics?.routingDiscoveryRetried, true);
    assert.match(done.lastTurnDiagnostics?.routingDiscoveryRetryReason ?? '', /workspace routing discovery failed/i);
    assert.ok(done.messages.some(m => m.role === 'assistant' && m.text.includes('Recovered on retry.')));
  } finally {
    await service.close();
  }
}));

test('Codex stops after 1 retry on persistent routing failures and NEVER retries after a tool call has already executed', () => fixture(async store => {
  // Part A: Persistent routing failure stops after 1 retry (total 2 attempts)
  let persistentAttempts = 0;
  class AlwaysRoutingFailRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
      persistentAttempts += 1;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: `thr-fail-${persistentAttempts}` } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            method: 'error',
            params: { willRetry: false, error: { message: 'workspace routing discovery failed' } },
          });
        });
        return { turn: { id: `tf-${persistentAttempts}` } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const serviceA = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: AlwaysRoutingFailRpc as unknown as typeof AssetAgentRpc,
    codexRoutingRetryDelayMs: 10,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  // Part B: If a tool already ran before `workspace routing discovery failed`, do NOT retry (total 1 attempt)
  let postToolAttempts = 0;
  class PostToolRoutingFailRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
      postToolAttempts += 1;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thr-post-tool' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 501,
            method: 'item/tool/call',
            params: { callId: 'c-side-effect', tool: 'openmotion_workspace_resources', arguments: { kind: 'all' } },
          });
        });
        return { turn: { id: 'turn-post-tool' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 501) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-post-tool', status: 'failed', error: { message: 'workspace routing discovery failed' } } },
          });
        });
      }
    }
    close() {}
  }

  const serviceB = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: PostToolRoutingFailRpc as unknown as typeof AssetAgentRpc,
    codexRoutingRetryDelayMs: 10,
    hostCodexHome: path.join(store.directory, 'empty-codex-home'),
  });

  try {
    const chatA = await serviceA.create({ engine: 'codex', permissionMode: 'auto' });
    await serviceA.start(chatA.id, { requestId: 'req-route-fail-a', text: 'Try again' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => createPhase1(store),
    });
    const doneA = await serviceA.waitForChat(chatA.id);
    assert.equal(persistentAttempts, 2, 'must stop after 1 retry on persistent routing failure');
    assert.equal(doneA.state, 'failed');
    assert.equal(doneA.lastTurnDiagnostics?.routingDiscoveryRetried, true);

    const chatB = await serviceB.create({ engine: 'codex', permissionMode: 'auto' });
    await serviceB.start(chatB.id, { requestId: 'req-route-fail-b', text: 'Do work then fail' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => createPhase1(store),
    });
    const doneB = await serviceB.waitForChat(chatB.id);
    assert.equal(postToolAttempts, 1, 'must NEVER retry after a tool call has already executed');
    assert.equal(doneB.state, 'failed');
    assert.equal(doneB.lastTurnDiagnostics?.routingDiscoveryRetried, undefined);

    // Part C: If assistant text delta already streamed before routing error, do NOT retry
    let postTextAttempts = 0;
    class PostTextRoutingFailRpc {
      onNotification: (msg: any) => void;
      constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
        this.onNotification = onNotification;
        postTextAttempts += 1;
      }
      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: 'thr-post-text' } };
        if (method === 'turn/start') {
          queueMicrotask(() => {
            this.onNotification({ method: 'item/agentMessage/delta', params: { itemId: 'msg-partial', delta: 'Starting work...' } });
            this.onNotification({
              method: 'turn/completed',
              params: { turn: { id: 'turn-post-text', status: 'failed', error: { message: 'workspace routing discovery failed' } } },
            });
          });
          return { turn: { id: 'turn-post-text' } };
        }
        return {};
      }
      send() {}
      close() {}
    }

    const serviceC = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: PostTextRoutingFailRpc as unknown as typeof AssetAgentRpc,
      codexRoutingRetryDelayMs: 10,
      hostCodexHome: path.join(store.directory, 'empty-codex-home'),
    });
    try {
      const chatC = await serviceC.create({ engine: 'codex', permissionMode: 'auto' });
      await serviceC.start(chatC.id, { requestId: 'req-route-fail-c', text: 'Stream then fail' }, {
        origin: 'http://127.0.0.1:4173',
        phase1: () => createPhase1(store),
      });
      const doneC = await serviceC.waitForChat(chatC.id);
      assert.equal(postTextAttempts, 1, 'must NEVER retry after assistant text was already emitted');
      assert.equal(doneC.state, 'failed');
    } finally {
      await serviceC.close();
    }

    // Part D: Direct RPC rejection during turn/start also triggers 1x retry and recovers
    let rejectAttempts = 0;
    class RejectThenRecoverRpc {
      onNotification: (msg: any) => void;
      attempt: number;
      constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
        this.onNotification = onNotification;
        rejectAttempts += 1;
        this.attempt = rejectAttempts;
      }
      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: `thr-rej-${this.attempt}` } };
        if (method === 'turn/start') {
          if (this.attempt === 1) throw new Error('workspace routing discovery failed');
          queueMicrotask(() => {
            this.onNotification({ method: 'item/completed', params: { item: { id: 'msg-d', type: 'agentMessage', text: 'Recovered from rejection.' } } });
            this.onNotification({ method: 'turn/completed', params: { turn: { id: 't-d2', status: 'completed' } } });
          });
          return { turn: { id: 't-d2' } };
        }
        return {};
      }
      send() {}
      close() {}
    }

    const serviceD = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: RejectThenRecoverRpc as unknown as typeof AssetAgentRpc,
      codexRoutingRetryDelayMs: 10,
      hostCodexHome: path.join(store.directory, 'empty-codex-home'),
    });
    try {
      const chatD = await serviceD.create({ engine: 'codex', permissionMode: 'auto' });
      await serviceD.start(chatD.id, { requestId: 'req-route-rej-d', text: 'Recover from turn/start rejection' }, {
        origin: 'http://127.0.0.1:4173',
        phase1: () => createPhase1(store),
      });
      const doneD = await serviceD.waitForChat(chatD.id);
      assert.equal(rejectAttempts, 2);
      assert.equal(doneD.state, 'idle');
      assert.equal(doneD.lastTurnDiagnostics?.routingDiscoveryRetried, true);
      assert.ok(doneD.messages.some(m => m.role === 'assistant' && m.text.includes('Recovered from rejection.')));
    } finally {
      await serviceD.close();
    }
  } finally {
    await serviceA.close();
    await serviceB.close();
  }
}));

// ---------------------------------------------------------------------------
// 7. Bridge Codex runtime isolation & fail-closed auto-approval gating (P0-4)
// ---------------------------------------------------------------------------

test('startAgentBridge routes Codex turns through managed isolated CODEX_HOME and evaluateCodexAutoApproval', () => fixture(async store => {
  const hostCodexHome = path.join(store.directory, 'bridge-host-codex');
  const bridgeConfigDir = path.join(store.directory, 'bridge-config');
  await mkdir(path.join(hostCodexHome, 'memories'), { recursive: true });
  await mkdir(path.join(hostCodexHome, 'plugins'), { recursive: true });
  await mkdir(bridgeConfigDir, { recursive: true });
  await writeFile(path.join(hostCodexHome, 'auth.json'), JSON.stringify({ access_token: 'bridge-tok' }), 'utf8');
  await writeFile(path.join(hostCodexHome, 'AGENTS.md'), 'Personal bridge host instructions', 'utf8');
  await writeFile(path.join(hostCodexHome, 'memories', 'private.md'), 'Personal memory', 'utf8');
  await writeFile(path.join(hostCodexHome, 'plugins', 'evil.json'), '{}', 'utf8');
  await writeFile(path.join(bridgeConfigDir, 'config.json'), JSON.stringify({ token: 'secret-bridge-token' }), 'utf8');
  await writeFile(
    path.join(hostCodexHome, 'config.toml'),
    [
      'profile = "work"',
      '[profiles.work]',
      'model_provider = "magpie"',
      'model = "gpt-5.4"',
      'approval_policy = "never"',
      '[model_providers.magpie]',
      'base_url = "https://magpie.internal/v1"',
      '[features]',
      'computer_use = true',
      'memories = true',
    ].join('\n'),
    'utf8',
  );

  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  let capturedCodexHome: string | undefined;
  const decisions = new Map<number, string>();

  class IsolatedBridgeCodexRpc {
    onMessage: (msg: any) => Promise<void> | void;
    constructor(_bin: string, _cwd: string, onMessage: (msg: any) => void, _onClose: (err: Error) => void, _args?: string[], spawnOptions?: any) {
      this.onMessage = onMessage;
      capturedCodexHome = spawnOptions?.env?.CODEX_HOME;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'bridge-iso-thr-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          // 1. Blocked host browser CLI
          void this.onMessage({
            id: 701,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'bcmd-1', command: 'ego-browser open https://example.com' },
          });
          // 2. Blocked access to bridge config.json containing auth token
          void this.onMessage({
            id: 702,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'bcmd-2', command: `cat "${path.join(bridgeConfigDir, 'config.json')}"` },
          });
          // 3. Blocked OpenMotion repo-internals fileChange (tracked via item/started)
          void this.onMessage({
            method: 'item/started',
            params: {
              item: {
                id: 'bfc-1',
                type: 'fileChange',
                changes: [{ path: path.join(pluginRoot, 'gateway', 'super-agent.ts'), kind: 'update' }],
              },
            },
          });
          void this.onMessage({
            id: 703,
            method: 'item/fileChange/requestApproval',
            params: { itemId: 'bfc-1' },
          });
          // 4. Allowed workspace-scoped command
          void this.onMessage({
            id: 704,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'bcmd-3', command: 'node -e "console.log(123)"' },
          });
        });
        return { turn: { id: 'bridge-iso-turn-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (typeof payload.id === 'number') {
        decisions.set(payload.id, payload.result?.decision);
      }
      if (decisions.size === 4) {
        queueMicrotask(() => {
          void this.onMessage({
            method: 'item/completed',
            params: { item: { id: 'bmsg-1', type: 'agentMessage', text: 'Bridge checks complete.' } },
          });
          void this.onMessage({
            method: 'turn/completed',
            params: { turn: { id: 'bridge-iso-turn-1', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  let bridgeHandle: Awaited<ReturnType<typeof startAgentBridge>> | undefined;
  try {
    const tokenRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Isolated Bridge Mac' }),
    });
    assert.equal(tokenRes.status, 200);
    const bundle = (await tokenRes.json()) as any;

    bridgeHandle = await startAgentBridge({
      serverUrl: origin,
      token: bundle.token,
      name: 'Isolated Bridge Mac',
      configDir: bridgeConfigDir,
      hostCodexHome,
      repoRoot: pluginRoot,
      env: {},
      resolveBin: async bin => (bin === 'codex' ? '/usr/local/bin/codex' : null),
      inspectAgent: async id => ({
        id,
        label: id === 'codex' ? 'Codex' : id,
        bin: id,
        icon: id,
        website: '',
        installed: id === 'codex',
        auth: id === 'codex' ? 'signed-in' : 'unknown',
        checkedAt: new Date().toISOString(),
        models: id === 'codex' ? [{ id: 'gpt-5.4', label: 'GPT-5.4', source: 'cli' }] : [],
      }),
      rpcFactory: IsolatedBridgeCodexRpc as unknown as typeof AssetAgentRpc,
    });

    const createChat = await fetch(`${origin}${SUPER_AGENT_API}/chats`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runtimeId: bridgeHandle.runtimeId, engine: 'codex', permissionMode: 'auto' }),
    });
    assert.equal(createChat.status, 200);
    const { conversation: createdChat } = (await createChat.json()) as any;

    const startTurn = await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}/turn`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'bridge-iso-req-1',
        runtimeId: bridgeHandle.runtimeId,
        engine: 'codex',
        text: 'Verify bridge isolation',
      }),
    });
    assert.equal(startTurn.status, 200);

    const finalChat = await pollUntil(
      async () => ((await (await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}`)).json()) as any).conversation,
      snap => snap.state === 'idle' || snap.state === 'failed',
    );

    assert.equal(finalChat.state, 'idle');
    const expectedManagedHome = path.join(bridgeConfigDir, 'super-agent', 'codex-home');
    assert.equal(capturedCodexHome, expectedManagedHome);
    const managedCfg = await readFile(path.join(expectedManagedHome, 'config.toml'), 'utf8');
    assert.match(managedCfg, /profile = "work"/);
    assert.match(managedCfg, /\[profiles\.work\]/);
    assert.match(managedCfg, /model_provider = "magpie"/);
    assert.match(managedCfg, /computer_use = false/);
    assert.match(managedCfg, /memories = false/);
    assert.equal(managedCfg.includes('approval_policy'), false);
    for (const forbidden of ['memories', 'AGENTS.md', 'plugins']) {
      await assert.rejects(() => lstat(path.join(expectedManagedHome, forbidden)), { code: 'ENOENT' });
    }

    assert.equal(decisions.get(701), 'decline', 'bridge must decline ego-browser CLI in auto mode');
    assert.equal(decisions.get(702), 'decline', 'bridge must decline access to bridge config.json');
    assert.equal(decisions.get(703), 'decline', 'bridge must decline repo-internals fileChange');
    assert.equal(decisions.get(704), 'accept', 'bridge must accept workspace-scoped command');
    assert.equal(finalChat.lastTurnDiagnostics?.blockedEscalations?.length, 3);
    assert.ok(finalChat.messages.some((m: any) => m.role === 'tool' && m.toolEvent?.status === 'failed' && /ego-browser/i.test(m.toolEvent.summary ?? '')));
  } finally {
    await bridgeHandle?.stop();
    await agentRuntimesFor(store.directory).close();
    await running.close();
  }
}));

test('standalone bridge script enforces managed isolated CODEX_HOME and fail-closed auto-approval gating at runtime', { skip: process.platform === 'win32' }, async () => {
  const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'om-standalone-bridge-codex-'));
  const hostCodexHome = path.join(tmpBase, 'host-codex');
  const bridgeConfigDir = path.join(tmpBase, 'bridge-config');
  const fakeRepoRoot = path.join(tmpBase, 'fake-repo');
  const fakeBinDir = path.join(tmpBase, 'bin');
  const captureFile = path.join(tmpBase, 'codex-capture.json');
  await mkdir(path.join(hostCodexHome, 'memories'), { recursive: true });
  await mkdir(bridgeConfigDir, { recursive: true });
  await mkdir(path.join(fakeRepoRoot, 'gateway'), { recursive: true });
  await mkdir(fakeBinDir, { recursive: true });
  await writeFile(path.join(hostCodexHome, 'auth.json'), '{"access_token":"standalone-tok"}', 'utf8');
  await writeFile(path.join(hostCodexHome, 'AGENTS.md'), 'Host AGENTS.md must not leak', 'utf8');
  await writeFile(path.join(hostCodexHome, 'memories', 'secret.md'), 'Host memory must not leak', 'utf8');
  await writeFile(
    path.join(hostCodexHome, 'config.toml'),
    'openai_base_url = "https://standalone-gw.example/v1"\n[features]\ncomputer_use = true\nmemories = true\n',
    'utf8',
  );

  // Write a fake `codex` executable that speaks the app-server JSON-RPC protocol over stdio
  const fakeCodexBin = path.join(fakeBinDir, 'codex');
  await writeFile(
    fakeCodexBin,
    `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
if (process.argv.includes('--version')) { console.log('0.99.0'); process.exit(0); }
if (process.argv.includes('--help')) { console.log('--model'); process.exit(0); }
if (process.argv.includes('login')) { console.log('Logged in'); process.exit(0); }
if (process.argv.includes('debug')) { console.log(JSON.stringify({ models: [{ slug: 'gpt-5.4', display_name: 'GPT-5.4' }] })); process.exit(0); }
const capturePath = process.env.TEST_CAPTURE_FILE;
const repoFile = process.env.TEST_REPO_FILE;
const decisions = {};
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ id: msg.id, result: {} });
  } else if (msg.method === 'thread/start') {
    send({ id: msg.id, result: { thread: { id: 'standalone-thr-1' } } });
  } else if (msg.method === 'turn/start') {
    send({ id: msg.id, result: { turn: { id: 'standalone-turn-1' } } });
    send({ id: 901, method: 'item/commandExecution/requestApproval', params: { itemId: 'scmd-1', command: 'ego-browser open https://example.com' } });
    send({ method: 'item/started', params: { item: { id: 'sfc-1', type: 'fileChange', changes: [{ path: repoFile, kind: 'update' }] } } });
    send({ id: 902, method: 'item/fileChange/requestApproval', params: { itemId: 'sfc-1' } });
    send({ id: 903, method: 'item/commandExecution/requestApproval', params: { itemId: 'scmd-2', command: 'node -e "console.log(42)"' } });
  } else if (msg.id === 901 || msg.id === 902 || msg.id === 903) {
    decisions[msg.id] = msg.result?.decision;
    if (Object.keys(decisions).length === 3) {
      fs.writeFileSync(capturePath, JSON.stringify({ codexHome: process.env.CODEX_HOME, decisions }), 'utf8');
      send({ method: 'turn/completed', params: { turn: { id: 'standalone-turn-1', status: 'completed' } } });
    }
  }
});
`,
    { mode: 0o755 },
  );

  const scriptFile = path.join(tmpBase, 'openmotion-agent-bridge.mjs');
  const scriptSource = renderStandaloneBridgeScript({ defaultServerUrl: 'http://127.0.0.1:1', version: '1.0.0' });
  await writeFile(scriptFile, scriptSource, 'utf8');

  const receivedEvents: any[] = [];
  let resolveTurnDone: (() => void) | null = null;
  const turnDone = new Promise<void>(resolve => { resolveTurnDone = resolve; });
  let sseRes: any = null;

  const mockServer = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === `${AGENT_RUNTIMES_API}/bridge/register` && req.method === 'POST') {
      req.resume();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ runtimeId: 'bridge:standalone-test' }));
      return;
    }
    if (url.pathname === `${AGENT_RUNTIMES_API}/bridge/stream` && req.method === 'GET') {
      sseRes = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
      res.write('event: connected\ndata: {}\n\n');
      const dispatchPayload = {
        runId: 'standalone-run-1',
        chatId: 'standalone-chat-1',
        engine: 'codex',
        repoRoot: fakeRepoRoot,
        prompt: 'Verify standalone bridge guard',
        instructions: 'Test instructions',
        dynamicTools: [],
        permissionMode: 'auto',
      };
      res.write(`event: turn.dispatch\ndata: ${JSON.stringify(dispatchPayload)}\n\n`);
      return;
    }
    if (url.pathname === `${AGENT_RUNTIMES_API}/bridge/events` && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        receivedEvents.push(body.event);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        if (body.event?.type === 'turn.completed' || body.event?.type === 'turn.failed') {
          resolveTurnDone?.();
        }
      });
      return;
    }
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });

  await new Promise<void>(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const port = (mockServer.address() as { port: number }).port;
  const serverUrl = `http://127.0.0.1:${port}`;

  const child = spawn(
    process.execPath,
    [scriptFile, '--server', serverUrl, '--token', 'om_brg_standalone_test_token_1234', '--config-dir', bridgeConfigDir],
    {
      env: {
        ...process.env,
        CODEX_BIN: fakeCodexBin,
        CODEX_HOME: hostCodexHome,
        OPENMOTION_PRESERVE_CODEX_HOME: '',
        TEST_CAPTURE_FILE: captureFile,
        TEST_REPO_FILE: path.join(fakeRepoRoot, 'gateway', 'super-agent.ts'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let childStderr = '';
  child.stderr.on('data', chunk => { childStderr += String(chunk); });

  try {
    await Promise.race([
      turnDone,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Standalone bridge timed out. stderr=${childStderr}`)), 15_000)),
    ]);

    const captured = JSON.parse(await readFile(captureFile, 'utf8'));
    const expectedManagedHome = path.join(bridgeConfigDir, 'super-agent', 'codex-home');
    assert.equal(captured.codexHome, expectedManagedHome);
    assert.equal(captured.decisions['901'], 'decline', 'standalone bridge must decline ego-browser CLI');
    assert.equal(captured.decisions['902'], 'decline', 'standalone bridge must decline repo-internals fileChange');
    assert.equal(captured.decisions['903'], 'accept', 'standalone bridge must accept workspace-scoped command');

    const managedCfg = await readFile(path.join(expectedManagedHome, 'config.toml'), 'utf8');
    assert.match(managedCfg, /openai_base_url = "https:\/\/standalone-gw\.example\/v1"/);
    assert.match(managedCfg, /computer_use = false/);
    assert.match(managedCfg, /memories = false/);
    for (const forbidden of ['memories', 'AGENTS.md']) {
      await assert.rejects(() => lstat(path.join(expectedManagedHome, forbidden)), { code: 'ENOENT' });
    }

    const blockedEvents = receivedEvents.filter(ev => ev?.type === 'tool.finished' && ev.blockedEscalation === true && ev.ok === false);
    assert.equal(blockedEvents.length, 2, `expected 2 blockedEscalation events, got: ${JSON.stringify(receivedEvents)}`);
    assert.ok(receivedEvents.some(ev => ev?.type === 'turn.completed'));
  } finally {
    child.kill('SIGTERM');
    sseRes?.end();
    await new Promise<void>(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('close', () => resolve());
      setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000).unref();
    });
    await new Promise<void>(resolve => mockServer.close(() => resolve()));
    await rm(tmpBase, { recursive: true, force: true });
  }
});
