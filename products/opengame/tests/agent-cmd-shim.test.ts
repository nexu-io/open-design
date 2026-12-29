import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { adoptAgentProcess, agentInvocation, claudeCliInvocation, cmdShellInvocation, resolveCmdShim, type AgentInvocation } from '../gateway/agent-discovery.ts';
import { renderStandaloneBridgeScript } from '../gateway/agent-bridge-script.ts';
import { clearLocalAgentResolveCache, resolveAgent, resolveLocalAgent, windowsLocalAgentDirs } from '../gateway/agents.ts';

// Verbatim Windows wrappers written by npm's cmd-shim (npm 7+, npm 6, npm 5/yarn classic) and pnpm.
const NPM7_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  '',
].join('\r\n');

const NPM6_SHIM = [
  '@ECHO off',
  'SETLOCAL',
  'CALL :find_dp0',
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  '"%_prog%"  "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*',
  'ENDLOCAL',
  'EXIT /b %errorlevel%',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  '',
].join('\r\n');

const NPM5_SHIM = [
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
  ') ELSE (',
  '  @SETLOCAL',
  '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  '  node  "%~dp0\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
  ')',
].join('\r\n');

const PNPM_SHIM = [
  '@SETLOCAL',
  '@IF NOT DEFINED NODE_PATH (',
  '  @SET "NODE_PATH=C:\\Users\\dev\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\node_modules"',
  ') ELSE (',
  '  @SET "NODE_PATH=C:\\Users\\dev\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\node_modules;%NODE_PATH%"',
  ')',
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\deepseek-harness\\bin\\dsh.js" %*',
  ') ELSE (',
  '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  '  node  "%~dp0\\global\\5\\node_modules\\deepseek-harness\\bin\\dsh.js" %*',
  ')',
].join('\r\n');

const NPM7_NODE_FLAGS_SHIM = NPM7_SHIM.replace('"%_prog%"  "%dp0%', '"%_prog%" --no-warnings --max-old-space-size=4096 "%dp0%');

const NPM7_EXE_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  '"%dp0%\\node_modules\\cursor-agent\\bin\\cursor-agent.exe"   %*',
  '',
].join('\r\n');

const NPM7_SH_SHIM = NPM7_SHIM
  .replace('SET "_prog=%dp0%\\node.exe"', 'SET "_prog=%dp0%\\/bin/sh.exe"')
  .replace('SET "_prog=node"', 'SET "_prog=/bin/sh"')
  .replace('@openai\\codex\\bin\\codex.js', 'tool\\bin\\tool.sh');

async function fixture(t: test.TestContext, files: string[]) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openmotion-cmd-shim-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of files) {
    const full = path.join(root, ...file.split('/'));
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, '');
  }
  return root;
}

async function writeShim(root: string, name: string, source: string) {
  const shim = path.join(root, name);
  await writeFile(shim, source);
  return shim;
}

test('npm 7+, npm 6, npm 5/yarn and pnpm cmd-shims resolve to their Node entry without a shell', async t => {
  const root = await fixture(t, [
    'node_modules/@openai/codex/bin/codex.js',
    'node_modules/opencode-ai/bin/opencode',
    'node_modules/@anthropic-ai/claude-code/cli.js',
    'global/5/node_modules/deepseek-harness/bin/dsh.js',
  ]);
  const cases: [string, string, string][] = [
    ['codex.cmd', NPM7_SHIM, 'node_modules/@openai/codex/bin/codex.js'],
    ['opencode.cmd', NPM6_SHIM, 'node_modules/opencode-ai/bin/opencode'],
    ['claude.cmd', NPM5_SHIM, 'node_modules/@anthropic-ai/claude-code/cli.js'],
    ['dsh.CMD', PNPM_SHIM, 'global/5/node_modules/deepseek-harness/bin/dsh.js'],
  ];
  for (const [name, source, target] of cases) {
    const shim = await writeShim(root, name, source);
    assert.deepEqual(await agentInvocation(shim, ['acp', '--model', 'x y']), {
      bin: process.execPath,
      args: [path.join(root, ...target.split('/')), 'acp', '--model', 'x y'],
    }, name);
  }
});

test('cmd-shims keep shebang Node flags and run packaged executables directly', async t => {
  const root = await fixture(t, [
    'node_modules/@openai/codex/bin/codex.js',
    'node_modules/cursor-agent/bin/cursor-agent.exe',
  ]);
  const flagged = await writeShim(root, 'codex.cmd', NPM7_NODE_FLAGS_SHIM);
  assert.deepEqual(await agentInvocation(flagged, ['--version']), {
    bin: process.execPath,
    args: ['--no-warnings', '--max-old-space-size=4096', path.join(root, 'node_modules/@openai/codex/bin/codex.js'), '--version'],
  });
  const exe = await writeShim(root, 'cursor-agent.cmd', NPM7_EXE_SHIM);
  assert.deepEqual(await agentInvocation(exe, ['-p']), { bin: path.join(root, 'node_modules/cursor-agent/bin/cursor-agent.exe'), args: ['-p'] });
});

test('unrecognised or missing shim targets fall back to an escaped cmd.exe invocation only when allowed', async t => {
  const root = await fixture(t, ['node_modules/tool/bin/tool.sh']);
  const sh = await writeShim(root, 'tool.cmd', NPM7_SH_SHIM);
  assert.equal(await resolveCmdShim(sh, NPM7_SH_SHIM), null);
  // The npm 7 wrapper points at a file that does not exist here, so it must not be trusted.
  const missing = await writeShim(root, 'codex.cmd', NPM7_SHIM);
  assert.equal(await resolveCmdShim(missing, NPM7_SHIM), null);
  const custom = await writeShim(root, 'custom.bat', '@echo off\r\ncall "C:\\Tools\\agent\\run.bat" %*\r\n');

  for (const shim of [sh, missing, custom]) {
    await assert.rejects(agentInvocation(shim, ['--version']), /Unsupported CLI shim/);
    const command = await agentInvocation(shim, ['--version'], { allowShell: true });
    assert.deepEqual(command.spawnOptions, { windowsVerbatimArguments: true });
    assert.deepEqual(command.args.slice(0, 3), ['/d', '/s', '/c']);
  }
});

test('cmd.exe fallback escapes shell metacharacters so arguments cannot run commands', () => {
  const command = cmdShellInvocation('C:\\Program Files\\Agent (x86)\\agent.cmd', ['hi & calc', '"quoted"', 'a|b>c', 'trail\\'], 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(command.bin, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(command.spawnOptions, { windowsVerbatimArguments: true });
  const line = command.args[3];
  assert.equal(line, [
    '"C:\\Program^ Files\\Agent^ ^(x86^)\\agent.cmd',
    '^^^"hi^^^ ^^^&^^^ calc^^^"',
    '^^^"\\^^^"quoted\\^^^"^^^"',
    '^^^"a^^^|b^^^>c^^^"',
    '^^^"trail\\\\^^^""',
  ].join(' '));
  // Every cmd.exe operator in user input stays caret-escaped.
  const userPart = line.slice(line.indexOf(' ') + 1, -1);
  assert.doesNotMatch(userPart, /(?<!\^)[&|<>]/);
  assert.throws(() => cmdShellInvocation('C:\\a.cmd', ['line1\nline2']), /multi-line/);
});

test('cmd.exe fallback rejects expansion characters in arguments and wrapper paths', () => {
  for (const value of ['%PATH%', '100%', 'a^b', '!PATH!', 'hello!']) {
    assert.throws(() => cmdShellInvocation('C:\\agent.cmd', [value]), /cannot be passed through cmd\.exe without changing their contents/);
    assert.throws(() => cmdShellInvocation(`C:\\${value}\\agent.cmd`, ['--version']), /cannot be passed through cmd\.exe without changing their contents/);
  }
});

test('real Windows CALL wrappers preserve supported arguments and reject expansion before launch', { skip: process.platform !== 'win32' }, async t => {
  const root = await fixture(t, []);
  const echo = path.join(root, 'echo.cjs');
  await writeFile(echo, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const args = ['', 'hello world', '中文参数', 'hi & echo CHANGED', 'a|b>c', '"quoted"', 'trail\\'];
  for (const delayed of ['DisableDelayedExpansion', 'EnableDelayedExpansion']) {
    const shim = await writeShim(root, `${delayed}.cmd`, `@echo off\r\nsetlocal ${delayed}\r\ncall "${process.execPath}" "${echo}" %*\r\n`);
    for (const value of ['%PR191_CANARY%', 'a^b', '!PR191_CANARY!']) {
      await assert.rejects(agentInvocation(shim, [value], { allowShell: true }), /cannot be passed through cmd\.exe without changing their contents/);
    }
    const command = await agentInvocation(shim, args, { allowShell: true });
    const { stdout } = await promisify(execFile)(command.bin, command.args, {
      ...command.spawnOptions, windowsHide: true, timeout: 10_000,
      env: { ...process.env, PR191_CANARY: 'EXPANDED_CANARY' },
    });
    assert.deepEqual(JSON.parse(stdout), args, delayed);
  }
});

test('recognised npm shims bypass fallback restrictions and preserve prompt contents', async t => {
  const root = await fixture(t, ['node_modules/@openai/codex/bin/codex.js']);
  const entry = path.join(root, 'node_modules/@openai/codex/bin/codex.js');
  await writeFile(entry, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const shim = await writeShim(root, 'codex.cmd', NPM7_SHIM);
  const args = ['%PATH%', 'a^b', '!PATH!', 'line1\nline2'];
  const command = await agentInvocation(shim, args, { allowShell: true });
  assert.deepEqual(command, {
    bin: process.execPath,
    args: [entry, ...args],
  });
  const { stdout } = await promisify(execFile)(command.bin, command.args, { windowsHide: true, timeout: 10_000 });
  assert.deepEqual(JSON.parse(stdout), args);
});

test('cmd-shim parsing ignores comments and statements that do not start with the launcher', async t => {
  const root = await fixture(t, ['scripts/check.js', 'node_modules/agent/cli.js']);
  const commented = await writeShim(root, 'agent.cmd', '@echo off\r\nrem node "%~dp0\\scripts\\check.js" %*\r\n:: node "%~dp0\\scripts\\check.js" %*\r\n"C:\\Tools\\agent.exe" %*\r\n');
  assert.equal(await resolveCmdShim(commented, await import('node:fs/promises').then(fs => fs.readFile(commented, 'utf8'))), null);
  const called = 'call node "%~dp0\\node_modules\\agent\\cli.js" %*';
  assert.equal(await resolveCmdShim(path.join(root, 'agent.cmd'), called), null);
});

test('cmd.exe fallback children stop their whole process tree on Windows only', () => {
  const fake = () => Object.assign(new EventEmitter(), { pid: undefined, exitCode: null, signalCode: null, kill: () => true }) as unknown as ChildProcess;
  const direct = fake(); const directKill = direct.kill;
  assert.equal(adoptAgentProcess(direct, undefined, 'win32').kill, directKill);
  const posix = fake(); const posixKill = posix.kill;
  assert.equal(adoptAgentProcess(posix, { windowsVerbatimArguments: true }, 'linux').kill, posixKill);
  const windows = fake(); const windowsKill = windows.kill;
  const adopted = adoptAgentProcess(windows, { windowsVerbatimArguments: true }, 'win32');
  assert.notEqual(adopted.kill, windowsKill);
  // Without a pid there is no tree to kill, so it falls back to the original kill.
  assert.equal(adopted.kill(), true);

  const killed: number[] = [];
  let fallbackKills = 0;
  const running = Object.assign(fake(), { pid: 4321, kill: () => { fallbackKills++; return true; } }) as unknown as ChildProcess;
  const tree = adoptAgentProcess(running, { windowsVerbatimArguments: true }, 'win32', pid => { killed.push(pid); });
  assert.equal(tree.kill(), true);
  assert.deepEqual(killed, [4321]);
  assert.equal(fallbackKills, 0);

  const noTaskkill = Object.assign(fake(), { pid: 99, kill: () => { fallbackKills++; return true; } }) as unknown as ChildProcess;
  adoptAgentProcess(noTaskkill, { windowsVerbatimArguments: true }, 'win32', () => { throw new Error('taskkill missing'); }).kill();
  assert.equal(fallbackKills, 1);

  const exited = Object.assign(fake(), { pid: 7, exitCode: 0, kill: () => { fallbackKills++; return false; } }) as unknown as ChildProcess;
  adoptAgentProcess(exited, { windowsVerbatimArguments: true }, 'win32', pid => { killed.push(pid); }).kill();
  assert.deepEqual(killed, [4321]);
});

test('cmd-shim resolves Scoop absolute executables and nested bundled-Node wrappers without cmd.exe', async t => {
  const root = await fixture(t, [
    'apps/claude/current/claude.exe',
    'versions/2026.11/node.exe',
    'versions/2026.11/index.js',
  ]);
  const scoopExe = path.join(root, 'apps', 'claude', 'current', 'claude.exe');
  const scoopShim = await writeShim(root, 'claude.cmd', `@"${scoopExe}" %*\r\n`);
  assert.deepEqual(await agentInvocation(scoopShim, ['--version'], { allowShell: true }), {
    bin: scoopExe,
    args: ['--version'],
  });

  const nestedNodeShim = await writeShim(
    root,
    'cursor-agent.cmd',
    '@echo off\r\n"%~dp0\\versions\\2026.11\\node.exe" "%~dp0\\versions\\2026.11\\index.js" %*\r\n',
  );
  assert.deepEqual(await agentInvocation(nestedNodeShim, ['acp'], { allowShell: true }), {
    bin: path.join(root, 'versions', '2026.11', 'node.exe'),
    args: [path.join(root, 'versions', '2026.11', 'index.js'), 'acp'],
  });
});

test('claudeCliInvocation keeps --append-system-prompt on standard shims and moves multi-line instructions to stdin on custom Windows wrappers', async t => {
  const root = await fixture(t, ['node_modules/@anthropic-ai/claude-code/cli.js']);
  const standardShim = await writeShim(root, 'claude.cmd', NPM5_SHIM);
  const instructions = 'Line 1 instructions\nLine 2 with 100% accuracy!';
  const baseArgs = ['-p', '--output-format', 'stream-json'];

  const standard = await claudeCliInvocation(standardShim, baseArgs, instructions, 'Build a puzzle game');
  assert.equal(standard.command.bin, process.execPath);
  assert.equal(standard.command.spawnOptions, undefined);
  assert.ok(standard.command.args.includes('--append-system-prompt'));
  assert.equal(standard.stdinPrompt, 'Build a puzzle game');

  // Custom CALL wrapper cannot be unwrapped statically and forces the cmd.exe fallback, which rejects multi-line argv.
  const customShim = await writeShim(root, 'custom-claude.cmd', '@echo off\r\ncall "C:\\Tools\\claude\\run.bat" %*\r\n');
  const fallback = await claudeCliInvocation(customShim, baseArgs, instructions, 'Build a puzzle game');
  assert.deepEqual(fallback.command.spawnOptions, { windowsVerbatimArguments: true });
  assert.ok(!fallback.command.args.join(' ').includes('--append-system-prompt'));
  assert.match(fallback.stdinPrompt, /<openmotion-system-instructions>[\s\S]*Line 2 with 100% accuracy![\s\S]*<\/openmotion-system-instructions>\n\nBuild a puzzle game/);
});

type BridgeShimHelpers = {
  resolveCmdShim: (shim: string, source: string) => Promise<{ kind: 'node' | 'exe'; target: string; nodeArgs: string[] } | null>;
  cmdShellInvocation: (bin: string, args: string[], comspec?: string) => AgentInvocation;
  adoptAgentProcess: <T extends ChildProcess>(
    child: T,
    spawnOptions: AgentInvocation['spawnOptions'],
    platform?: NodeJS.Platform,
    killTree?: (pid: number) => void,
  ) => T;
  agentInvocation: (bin: string, args: string[], options?: { allowShell?: boolean }) => Promise<AgentInvocation>;
  claudeCliInvocation: (bin: string, baseArgs: string[], instructions: string, prompt: string) => Promise<{ command: AgentInvocation; stdinPrompt: string }>;
};

function loadBridgeShimHelpers(): BridgeShimHelpers {
  const script = renderStandaloneBridgeScript();
  const start = script.indexOf('const WINDOWS_BATCH_RE =');
  const end = script.indexOf('async function probeCli(');
  assert.ok(start >= 0 && end > start, 'standalone bridge script must contain the Windows shim helper block');
  const block = script.slice(start, end);
  const factory = new Function(
    'path',
    'readFile',
    'stat',
    'execFileSync',
    'process',
    `${block}\nreturn { resolveCmdShim, cmdShellInvocation, adoptAgentProcess, agentInvocation, claudeCliInvocation };`,
  ) as (
    p: typeof path,
    rf: typeof readFile,
    st: typeof stat,
    efs: typeof execFileSync,
    proc: typeof process,
  ) => BridgeShimHelpers;
  return factory(path, readFile, stat, execFileSync, process);
}

test('standalone bridge script Windows shim helpers stay in parity with gateway/agent-discovery.ts', async t => {
  const bridge = loadBridgeShimHelpers();
  const root = await fixture(t, [
    'node.exe',
    'node_modules/@openai/codex/bin/codex.js',
    'node_modules/opencode-ai/bin/opencode',
    'node_modules/@anthropic-ai/claude-code/cli.js',
    'global/5/node_modules/deepseek-harness/bin/dsh.js',
    'node_modules/cursor-agent/bin/cursor-agent.exe',
    'node_modules/tool/bin/tool.sh',
    'apps/claude/current/claude.exe',
    'versions/2026.11/node.exe',
    'versions/2026.11/index.js',
  ]);
  const scoopExe = path.join(root, 'apps', 'claude', 'current', 'claude.exe');
  const shims: [string, string][] = [
    ['codex.cmd', NPM7_SHIM],
    ['opencode.cmd', NPM6_SHIM],
    ['claude.cmd', NPM5_SHIM],
    ['dsh.CMD', PNPM_SHIM],
    ['codex-flags.cmd', NPM7_NODE_FLAGS_SHIM],
    ['cursor-exe.cmd', NPM7_EXE_SHIM],
    ['scoop-claude.cmd', `@"${scoopExe}" %*\r\n`],
    ['cursor-nested.cmd', '@echo off\r\n"%~dp0\\versions\\2026.11\\node.exe" "%~dp0\\versions\\2026.11\\index.js" %*\r\n'],
    ['tool-sh.cmd', NPM7_SH_SHIM],
    ['missing-target.cmd', NPM7_SHIM.replace('codex.js', 'does-not-exist.js')],
    ['custom-call.bat', '@echo off\r\ncall "C:\\Tools\\agent\\run.bat" %*\r\n'],
  ];

  for (const [name, source] of shims) {
    const shim = await writeShim(root, name, source);
    assert.deepEqual(await bridge.resolveCmdShim(shim, source), await resolveCmdShim(shim, source), `resolveCmdShim(${name})`);
    const args = ['acp', '--model', 'x y', '"quoted"'];
    const expectedAllowed = await agentInvocation(shim, args, { allowShell: true });
    if (source === NPM7_SHIM || source === NPM6_SHIM) {
      assert.equal(expectedAllowed.bin, path.join(root, 'node.exe'), `bundled Node for ${name}`);
    }
    const actualAllowed = await bridge.agentInvocation(shim, args, { allowShell: true });
    assert.deepEqual(actualAllowed, expectedAllowed, `agentInvocation(${name}, allowShell: true)`);

    let expectedError: string | null = null;
    let expectedStrict: AgentInvocation | null = null;
    try { expectedStrict = await agentInvocation(shim, args); } catch (error) { expectedError = (error as Error).message; }
    if (expectedError !== null) {
      await assert.rejects(bridge.agentInvocation(shim, args), error => (error as Error).message === expectedError, `strict reject(${name})`);
    } else {
      assert.deepEqual(await bridge.agentInvocation(shim, args), expectedStrict, `strict agentInvocation(${name})`);
    }
  }

  // Exact cmd.exe escaping & rejection parity.
  assert.deepEqual(
    bridge.cmdShellInvocation('C:\\Program Files\\Agent (x86)\\agent.cmd', ['hi & calc', '"quoted"', 'a|b>c', 'trail\\'], 'C:\\Windows\\System32\\cmd.exe'),
    cmdShellInvocation('C:\\Program Files\\Agent (x86)\\agent.cmd', ['hi & calc', '"quoted"', 'a|b>c', 'trail\\'], 'C:\\Windows\\System32\\cmd.exe'),
  );
  for (const badArg of ['line1\nline2', '%PATH%', 'a^b', '!PATH!']) {
    let expectedMsg = '';
    try { cmdShellInvocation('C:\\agent.cmd', [badArg]); } catch (error) { expectedMsg = (error as Error).message; }
    assert.throws(() => bridge.cmdShellInvocation('C:\\agent.cmd', [badArg]), error => (error as Error).message === expectedMsg, badArg);
  }

  // Exact claudeCliInvocation parity on both standard npm shim and custom CALL .bat wrapper.
  const instructions = 'Line 1 instructions\nLine 2 with 100% accuracy!';
  const baseArgs = ['-p', '--output-format', 'stream-json'];
  for (const name of ['claude.cmd', 'custom-call.bat']) {
    const shim = path.join(root, name);
    assert.deepEqual(
      await bridge.claudeCliInvocation(shim, baseArgs, instructions, 'Build a puzzle game'),
      await claudeCliInvocation(shim, baseArgs, instructions, 'Build a puzzle game'),
      `claudeCliInvocation(${name})`,
    );
  }

  // adoptAgentProcess tree-kill parity.
  const killed: number[] = [];
  const fake = Object.assign(new EventEmitter(), { pid: 5555, exitCode: null, signalCode: null, kill: () => true }) as unknown as ChildProcess;
  bridge.adoptAgentProcess(fake, { windowsVerbatimArguments: true }, 'win32', pid => { killed.push(pid); }).kill();
  assert.deepEqual(killed, [5555]);
});

test('windowsLocalAgentDirs returns standard Windows package manager shim directories', () => {
  assert.deepEqual(
    windowsLocalAgentDirs('C:\\Users\\dev', {
      APPDATA: 'C:\\Users\\dev\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
    }),
    [
      'C:\\Users\\dev\\AppData\\Roaming\\npm',
      'C:\\Users\\dev\\AppData\\Local\\pnpm',
      'C:\\Users\\dev\\AppData\\Local\\Volta\\bin',
      'C:\\Users\\dev\\AppData\\Local\\cursor-agent',
      'C:\\Users\\dev\\AppData\\Local\\Microsoft\\WinGet\\Links',
      'C:\\Users\\dev\\scoop\\shims',
    ],
  );
  assert.deepEqual(windowsLocalAgentDirs('C:\\Users\\dev', {}), ['C:\\Users\\dev\\scoop\\shims']);
});

test('Windows discovery finds .bat and %LOCALAPPDATA%/%APPDATA% wrappers and routes custom wrappers through cmd.exe', { skip: process.platform !== 'win32' }, async t => {
  const root = await fixture(t, [
    'appdata/npm/node_modules/@openai/codex/bin/codex.js',
    'localappdata/cursor-agent/versions/2026.11/node.exe',
    'localappdata/cursor-agent/versions/2026.11/index.js',
  ]);
  const pathBin = path.join(root, 'path-bin');
  const homeDir = path.join(root, 'home');
  const appdata = path.join(root, 'appdata');
  const localappdata = path.join(root, 'localappdata');
  const npmDir = path.join(appdata, 'npm');
  const pnpmDir = path.join(localappdata, 'pnpm');
  const voltaDir = path.join(localappdata, 'Volta', 'bin');
  const cursorDir = path.join(localappdata, 'cursor-agent');
  const wingetDir = path.join(localappdata, 'Microsoft', 'WinGet', 'Links');
  const scoopDir = path.join(homeDir, 'scoop', 'shims');
  for (const dir of [pathBin, npmDir, pnpmDir, voltaDir, cursorDir, wingetDir, scoopDir]) {
    await mkdir(dir, { recursive: true });
  }

  const echo = path.join(root, 'echo.cjs');
  await writeFile(echo, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const callWrapper = `@echo off\r\ncall "${process.execPath}" "${echo}" %*\r\n`;

  const claudeBat = await writeShim(pathBin, 'claude.bat', callWrapper);
  const codexCmd = await writeShim(npmDir, 'codex.cmd', NPM7_SHIM);
  const opencodeBat = await writeShim(pnpmDir, 'opencode.bat', callWrapper);
  const geminiCmd = await writeShim(voltaDir, 'gemini.cmd', callWrapper);
  const cursorCmd = await writeShim(
    cursorDir,
    'cursor-agent.cmd',
    '@echo off\r\n"%~dp0\\versions\\2026.11\\node.exe" "%~dp0\\versions\\2026.11\\index.js" %*\r\n',
  );
  const piBat = await writeShim(wingetDir, 'pi.bat', callWrapper);
  const scoopBat = await writeShim(scoopDir, 'hermes.bat', callWrapper);

  const envKeys = [
    'PATH',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'CLAUDE_BIN',
    'CODEX_BIN',
    'CODEX_APP_RUNTIME_CLI_PATH',
    'OPENCODE_BIN',
    'GEMINI_BIN',
    'CURSOR-AGENT_BIN',
    'PI_BIN',
    'HERMES_BIN',
  ] as const;
  const saved = new Map<string, string | undefined>(envKeys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    clearLocalAgentResolveCache();
  });

  process.env.PATH = pathBin;
  process.env.USERPROFILE = homeDir;
  process.env.APPDATA = appdata;
  process.env.LOCALAPPDATA = localappdata;
  for (const key of ['CLAUDE_BIN', 'CODEX_BIN', 'CODEX_APP_RUNTIME_CLI_PATH', 'OPENCODE_BIN', 'GEMINI_BIN', 'CURSOR-AGENT_BIN', 'PI_BIN', 'HERMES_BIN']) {
    delete process.env[key];
  }
  clearLocalAgentResolveCache();

  // PATH .bat discovery via both resolveAgent and resolveLocalAgent + live cmd.exe execution.
  assert.equal(await resolveAgent('claude'), claudeBat);
  assert.equal(await resolveLocalAgent('claude'), claudeBat);
  const claudeCmd = await agentInvocation(claudeBat, ['--version', 'a & b'], { allowShell: true });
  assert.deepEqual(claudeCmd.spawnOptions, { windowsVerbatimArguments: true });
  assert.deepEqual(claudeCmd.args.slice(0, 3), ['/d', '/s', '/c']);
  const { stdout: claudeOut } = await promisify(execFile)(claudeCmd.bin, claudeCmd.args, {
    ...claudeCmd.spawnOptions,
    windowsHide: true,
    timeout: 10_000,
  });
  assert.deepEqual(JSON.parse(claudeOut), ['--version', 'a & b']);

  const claudeMulti = await claudeCliInvocation(claudeBat, ['-p'], 'Line 1\nLine 2 100%', 'Build game');
  assert.deepEqual(claudeMulti.command.spawnOptions, { windowsVerbatimArguments: true });
  assert.match(claudeMulti.stdinPrompt, /<openmotion-system-instructions>[\s\S]*Line 2 100%/);
  const { stdout: claudeMultiOut } = await promisify(execFile)(claudeMulti.command.bin, claudeMulti.command.args, {
    ...claudeMulti.command.spawnOptions,
    windowsHide: true,
    timeout: 10_000,
  });
  assert.deepEqual(JSON.parse(claudeMultiOut), ['-p']);

  // APPDATA\npm codex.cmd discovery unwraps directly to Node without cmd.exe.
  assert.equal(await resolveAgent('codex'), codexCmd);
  assert.equal(await resolveLocalAgent('codex'), codexCmd);
  assert.deepEqual(await agentInvocation(codexCmd, ['--version'], { allowShell: true }), {
    bin: process.execPath,
    args: [path.join(npmDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), '--version'],
  });

  // LOCALAPPDATA package manager directories (.bat and .cmd).
  assert.equal(await resolveLocalAgent('opencode'), opencodeBat);
  const opencodeCmd = await agentInvocation(opencodeBat, ['acp'], { allowShell: true });
  assert.deepEqual(opencodeCmd.spawnOptions, { windowsVerbatimArguments: true });
  const { stdout: opencodeOut } = await promisify(execFile)(opencodeCmd.bin, opencodeCmd.args, {
    ...opencodeCmd.spawnOptions,
    windowsHide: true,
    timeout: 10_000,
  });
  assert.deepEqual(JSON.parse(opencodeOut), ['acp']);

  assert.equal(await resolveLocalAgent('gemini'), geminiCmd);
  assert.equal(await resolveLocalAgent('cursor-agent'), cursorCmd);
  assert.deepEqual(await agentInvocation(cursorCmd, ['acp'], { allowShell: true }), {
    bin: path.join(cursorDir, 'versions', '2026.11', 'node.exe'),
    args: [path.join(cursorDir, 'versions', '2026.11', 'index.js'), 'acp'],
  });
  assert.equal(await resolveLocalAgent('pi'), piBat);
  assert.equal(await resolveLocalAgent('hermes'), scoopBat);
});
