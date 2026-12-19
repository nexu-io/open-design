/**
 * Non-interactive daemon children must not flash a console window on Windows
 * (issue #9467). `windowsHide` is the flag Node hands to `CreateProcess` to
 * suppress that window; it is a no-op on macOS and Linux, so most call sites
 * pass it unconditionally and the two whose options already branch on platform
 * pass `process.platform === 'win32'`.
 *
 * A console window is only observable on a Windows desktop, so there is no
 * behaviour a Linux/macOS CI can assert against directly. What IS observable
 * everywhere is the options object each call site hands to `child_process`, so
 * this suite drives the daemon's real exported seams with `node:child_process`
 * mocked and asserts on what actually reaches `spawn` / `spawnSync` /
 * `execFile`. A caller that passes `windowsHide` into a helper which then drops
 * it fails here exactly like a bare `spawn()` would.
 *
 * The call sites with no seam reachable without a provider CLI, a HyperFrames
 * render or the daemon composition root are covered by the source scan at the
 * bottom, which parses every owned module and requires the flag on each
 * non-interactive call site it finds.
 */
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from '@babel/parser';
import type { Node, ObjectExpression } from '@babel/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captures = vi.hoisted(() => ({
  spawn: [] as unknown[][],
  spawnSync: [] as unknown[][],
  execFile: [] as unknown[][],
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const fakeChild = () => {
    const stream = () => Object.assign(new EventEmitter(), {
      setEncoding: () => undefined,
      resume: () => undefined,
      destroy: () => undefined,
    });
    const child = Object.assign(new EventEmitter(), {
      pid: 4321,
      exitCode: null,
      signalCode: null,
      killed: false,
      stdin: Object.assign(new EventEmitter(), {
        write: () => true,
        end: () => undefined,
        destroy: () => undefined,
      }),
      stdout: stream(),
      stderr: stream(),
      kill: () => true,
      unref: () => undefined,
    });
    // Every consumer settles on `close` (or `exit`); emitting both keeps the
    // per-call timeout timers from holding the test process open.
    setImmediate(() => {
      child.emit('exit', null, null);
      child.emit('close', null, null);
    });
    return child;
  };
  return {
    ...actual,
    spawn: (...args: unknown[]) => {
      captures.spawn.push(args);
      return fakeChild();
    },
    spawnSync: (...args: unknown[]) => {
      captures.spawnSync.push(args);
      return { status: 0, error: undefined };
    },
    execFile: (...args: unknown[]) => {
      captures.execFile.push(args);
      const callback = args[args.length - 1];
      if (typeof callback === 'function') {
        setImmediate(() => callback(null, '', ''));
      }
      return fakeChild();
    },
  };
});

import { detectAcpModels } from '../src/agent-protocol/acp/models.js';
import { cleanupClosedCodexThread } from '../src/agent-protocol/codex-app-server/thread-cleanup.js';
import { assertMotionExport } from '../src/artifacts/motion-delivery.js';
import { createBrowserSessionService } from '../src/browser-sessions.js';
import { extractVideoFirstFrameWithFfmpeg } from '../src/chat-artifacts/video-cover.js';
import { installCodexMcp } from '../src/codex-cli.js';
import { installFromTarget } from '../src/library-install.js';
import { compareMotionFilms } from '../src/media/motion-compare.js';
import { buildMotionReference } from '../src/media/motion-reference.js';
import { resolveYtDlp } from '../src/media/yt-dlp.js';
import { spawnAgentProcess } from '../src/runtimes/agent-process.js';
import { execFileBuffered } from '../src/services/login-shell.js';
import { runVelaCommand } from '../src/integrations/vela-command.js';
import { removeOdNextTaskInputSnapshot } from '../src/strategies/od-next/task-input-snapshot.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'od-windows-hide-'));
  tempDirs.push(dir);
  return dir;
}

/** A real `ftyp` header, so assertMotionExport reaches its two ffmpeg probes. */
function fixtureMp4(): string {
  const file = path.join(tempDir(), 'motion.mp4');
  const header = Buffer.alloc(64);
  header.write('ftyp', 4, 'ascii');
  writeFileSync(file, header);
  return file;
}

/** `spawn` / `spawnSync` / `execFile` all take their options as argument 2. */
function optionsOf(calls: unknown[][], index = 0): Record<string, unknown> {
  const call = calls[index];
  if (!call) throw new Error(`no child-process call captured at index ${index}`);
  const options = call[2];
  if (!options || typeof options !== 'object') {
    throw new Error(`captured call ${index} passed no options object`);
  }
  return options as Record<string, unknown>;
}

/** The call site passes `windowsHide: true` unconditionally. */
function expectAlwaysHidden(calls: unknown[][], index = 0): void {
  expect(optionsOf(calls, index).windowsHide).toBe(true);
}

/** The call site already branches on platform, so it hides on Windows only. */
function expectHiddenOnWindows(calls: unknown[][], index = 0): void {
  expect(optionsOf(calls, index).windowsHide).toBe(process.platform === 'win32');
}

beforeEach(() => {
  captures.spawn.length = 0;
  captures.spawnSync.length = 0;
  captures.execFile.length = 0;
  vi.stubEnv('OD_BROWSER_EXECUTABLE_PATH', process.execPath);
  vi.stubEnv('VELA_BIN', process.execPath);
});

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('non-interactive daemon children pass windowsHide (issue #9467)', () => {
  it('the ACP model probe hides its console', async () => {
    await detectAcpModels({ bin: process.execPath, args: [], timeoutMs: 0 }).catch(() => undefined);
    expectAlwaysHidden(captures.spawn);
  });

  it('the codex thread archiver hides its console', async () => {
    await cleanupClosedCodexThread({
      receipt: { threadId: 'thread-1', historyMode: 'legacy' } as never,
      command: process.execPath,
      args: [],
      cwd: process.cwd(),
      env: process.env,
    });
    expectHiddenOnWindows(captures.spawn);
  });

  it('the motion export check hides both bundled-ffmpeg probes', async () => {
    await assertMotionExport(fixtureMp4(), {
      sourcePath: 'comp.html',
      videoPath: 'motion.mp4',
      audio: 'silent',
    });
    expect(captures.execFile.length).toBeGreaterThanOrEqual(2);
    for (let index = 0; index < captures.execFile.length; index += 1) {
      expectAlwaysHidden(captures.execFile, index);
    }
  });

  it('the system browser session hides the headless-Chrome console', async () => {
    await createBrowserSessionService().create().catch(() => undefined);
    expectAlwaysHidden(captures.spawn);
  });

  it('the video first-frame extractor hides the ffmpeg console', async () => {
    await extractVideoFirstFrameWithFfmpeg({
      absolutePath: path.join(tempDir(), 'clip.mp4'),
      outputPath: path.join(tempDir(), 'cover.jpg'),
      budgetMs: 1_000,
    }).catch(() => undefined);
    expectAlwaysHidden(captures.spawn);
  });

  it('the Codex MCP installer hides the codex CLI console', async () => {
    await installCodexMcp({ name: 'open-design', command: 'node', args: [], env: {} })
      .catch(() => undefined);
    expectAlwaysHidden(captures.spawn);
  });

  it('execFileBuffered hides the login-shell child console', async () => {
    await execFileBuffered(process.execPath, ['--version']);
    expectAlwaysHidden(captures.execFile);
  });

  it('execFileBuffered still lets a caller override windowsHide', async () => {
    await execFileBuffered(process.execPath, ['--version'], { windowsHide: false });
    expect(optionsOf(captures.execFile).windowsHide).toBe(false);
  });

  it('motion compare hides every ffmpeg child console', async () => {
    const projectDir = tempDir();
    writeFileSync(path.join(projectDir, 'reference.mp4'), 'not-a-real-video');
    writeFileSync(path.join(projectDir, 'candidate.mp4'), 'not-a-real-video');
    await compareMotionFilms({
      projectDir,
      reference: 'reference.mp4',
      candidate: 'candidate.mp4',
    }).catch(() => undefined);
    expect(captures.spawn.length).toBeGreaterThanOrEqual(2);
    for (let index = 0; index < captures.spawn.length; index += 1) {
      expectAlwaysHidden(captures.spawn, index);
    }
  });

  it('motion reference hides every ffmpeg child console', async () => {
    const projectDir = tempDir();
    writeFileSync(path.join(projectDir, 'reference.mp4'), 'not-a-real-video');
    await buildMotionReference({ projectDir, source: 'reference.mp4' }).catch(() => undefined);
    expect(captures.spawn.length).toBeGreaterThanOrEqual(1);
    for (let index = 0; index < captures.spawn.length; index += 1) {
      expectAlwaysHidden(captures.spawn, index);
    }
  });

  it('the yt-dlp version probe hides its console', async () => {
    await resolveYtDlp(null).catch(() => undefined);
    expectAlwaysHidden(captures.spawn);
  });

  it('the chat-run agent process hides its console', () => {
    spawnAgentProcess({
      command: process.execPath,
      args: [],
      env: process.env,
      cwd: process.cwd(),
      stdin: 'ignore',
      runDir: process.cwd(),
      runId: 'run-1',
    });
    expectHiddenOnWindows(captures.spawn);
  });

  it('the skill installer hides the git clone console', async () => {
    await installFromTarget(
      { source: 'github', url: 'https://github.com/owner/repo' },
      tempDir(),
      'skill',
    ).catch(() => undefined);
    expectAlwaysHidden(captures.execFile);
  });

  it('the vela CLI runner hides its console', async () => {
    await runVelaCommand(['--version'], { env: { ...process.env, VELA_BIN: process.execPath } })
      .catch(() => undefined);
    expectAlwaysHidden(captures.execFile);
  });

  it('the Windows snapshot remover hides its cmd.exe console', () => {
    const snapshotsRoot = tempDir();
    const snapshotDir = path.join(snapshotsRoot, 'task-1');
    mkdirSync(snapshotDir);

    const originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      removeOdNextTaskInputSnapshot(
        { taskExecutionId: 'task-1', snapshotDir, manifestSha256: 'unused-by-removal' },
        snapshotsRoot,
      );
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    }
    expect(captures.spawnSync.length).toBe(1);
    expectAlwaysHidden(captures.spawnSync);
  });
});

/** The modules this lane owns, relative to `apps/daemon`. */
const OWNED_MODULES = [
  'src/agent-protocol/acp/models.ts',
  'src/agent-protocol/codex-app-server/thread-cleanup.ts',
  'src/artifacts/motion-delivery.ts',
  'src/browser-sessions.ts',
  'src/chat-artifacts/video-cover.ts',
  'src/codex-cli.ts',
  'src/connectionTest.ts',
  'src/daemon-url.ts',
  'src/integrations/vela-command.ts',
  'src/integrations/vela.ts',
  'src/library-install.ts',
  'src/media/index.ts',
  'src/media/motion-compare.ts',
  'src/media/motion-reference.ts',
  'src/media/yt-dlp.ts',
  'src/memory-llm.ts',
  'src/runtimes/agent-process.ts',
  'src/runtimes/defs/byok-opencode.ts',
  'src/runtimes/env.ts',
  'src/runtimes/resolution.ts',
  'src/services/login-shell.ts',
  'src/sidecar/payload-desktop-handoff.ts',
  'src/strategies/od-next/task-input-snapshot.ts',
];

/**
 * Owned modules that reach `node:child_process` directly. The remaining owned
 * modules only mention `spawn` in prose or build an options object another
 * module consumes, so they contribute no call site.
 */
const MODULES_WITH_CALL_SITES: Record<string, true> = {
  'src/agent-protocol/acp/models.ts': true,
  'src/agent-protocol/codex-app-server/thread-cleanup.ts': true,
  'src/artifacts/motion-delivery.ts': true,
  'src/browser-sessions.ts': true,
  'src/chat-artifacts/video-cover.ts': true,
  'src/codex-cli.ts': true,
  'src/connectionTest.ts': true,
  'src/daemon-url.ts': true,
  'src/integrations/vela-command.ts': true,
  'src/integrations/vela.ts': true,
  'src/library-install.ts': true,
  'src/media/index.ts': true,
  'src/media/motion-compare.ts': true,
  'src/media/motion-reference.ts': true,
  'src/media/yt-dlp.ts': true,
  'src/memory-llm.ts': true,
  'src/runtimes/agent-process.ts': true,
  'src/services/login-shell.ts': true,
  'src/strategies/od-next/task-input-snapshot.ts': true,
};

/**
 * Call sites deliberately left without `windowsHide` because the child IS the
 * user's terminal — an inherited stdio the user reads, or a console the user
 * typed a command into. Deliberately empty for this lane: every
 * `node:child_process` call in the modules above is a background child whose
 * stdio the daemon pipes or ignores. The interactive entry points live in
 * `src/cli.ts`, `src/runtimes/terminal-launch.ts` and `src/terminals.ts`, which
 * this lane does not own and which pass `stdio: 'inherit'` on purpose.
 */
const INTERACTIVE_ALLOWLIST: Record<string, string> = {};

const CHILD_PROCESS_CALLS: Record<string, true> = {
  spawn: true,
  spawnSync: true,
  execFile: true,
  execFileSync: true,
  fork: true,
};

type CallSite = { line: number; callee: string; hides: boolean };

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value;
}

function callSites(source: string): CallSite[] {
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript'] });
  const found: CallSite[] = [];
  const pending: Node[] = [ast.program];
  while (pending.length) {
    const node = pending.pop()!;
    if (
      node.type === 'CallExpression'
      && node.callee.type === 'Identifier'
      && CHILD_PROCESS_CALLS[node.callee.name]
    ) {
      const options = node.arguments.find((arg): arg is ObjectExpression => arg.type === 'ObjectExpression');
      const hides = options?.properties.some((property) => {
        if (property.type !== 'ObjectProperty') return false;
        const key = property.key;
        return key.type === 'Identifier'
          ? key.name === 'windowsHide'
          : key.type === 'StringLiteral' && key.value === 'windowsHide';
      }) ?? false;
      found.push({
        line: node.loc?.start.line ?? 0,
        callee: node.callee.name,
        hides,
      });
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const entry of value) if (isNode(entry)) pending.push(entry);
      } else if (isNode(value)) {
        pending.push(value);
      }
    }
  }
  return found;
}

describe('every non-interactive child-process call site in the owned daemon modules hides its window', () => {
  it('leaves no bare spawn / spawnSync / execFile / execFileSync / fork', () => {
    const daemonRoot = path.resolve(import.meta.dirname, '..');
    const offenders: string[] = [];
    const withSites: string[] = [];

    for (const relative of OWNED_MODULES) {
      const sites = callSites(readFileSync(path.join(daemonRoot, relative), 'utf8'));
      if (sites.length) withSites.push(relative);
      for (const site of sites) {
        if (site.hides) continue;
        const key = `${relative}:${site.line}`;
        if (INTERACTIVE_ALLOWLIST[key]) continue;
        offenders.push(`${key} ${site.callee}(...)`);
      }
    }

    // Non-vacuity: a scanner that silently matched nothing would pass the
    // offenders check above. Pin the modules the scan must reach.
    expect([...withSites].sort()).toEqual(Object.keys(MODULES_WITH_CALL_SITES).sort());
    expect(offenders).toEqual([]);
  });
});
