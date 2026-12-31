import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Capture spawn options without launching anything. The stand-in is a plain
// EventEmitter, so `recordAgentProcessUntilGroupExits` skips it (it only
// records a real ChildProcess with a live PID).
const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: spawnMock };
});

import { spawnAgentProcess, type AgentProcessStdin } from '../../src/runtimes/agent-process.js';

function fakeChild(pid?: number): ChildProcess {
  const child = new EventEmitter() as EventEmitter & { pid?: number; kill: () => void };
  if (pid !== undefined) child.pid = pid;
  child.kill = () => {};
  return child as unknown as ChildProcess;
}

describe('spawnAgentProcess child options', () => {
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;

  afterEach(() => {
    Object.defineProperty(process, 'platform', platformDescriptor);
    spawnMock.mockReset();
  });

  function spawnRequest(stdin: AgentProcessStdin) {
    return {
      command: 'claude',
      args: ['--resume', 'session-1'],
      env: { PATH: process.env.PATH },
      cwd: 'C:\\projects\\demo',
      stdin,
      runDir: 'C:\\data\\runs\\run-1',
      runId: 'run-1',
    };
  }

  it.each([
    ['ignore', ['ignore', 'pipe', 'pipe']],
    ['pipe', ['pipe', 'pipe', 'pipe']],
  ] as const)('pins hidden, piped stdio and no shell for stdin %s on win32', (stdin, expectedStdio) => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    spawnMock.mockReturnValue(fakeChild());

    const result = spawnAgentProcess(spawnRequest(stdin));

    const opts = spawnMock.mock.calls[0]?.[2] ?? {};
    expect(opts.windowsHide).toBe(true);
    expect(opts.stdio).toEqual(expectedStdio);
    expect(opts.shell).toBe(false);
    expect(opts.detached).toBe(false);
    expect(opts.cwd).toBe('C:\\projects\\demo');
    expect(result.processGroupId).toBeNull();
  });

  it('keeps the POSIX process-group (detached) spawn while hiding no console switches', () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    spawnMock.mockReturnValue(fakeChild(4242));

    const result = spawnAgentProcess(spawnRequest('ignore'));

    const opts = spawnMock.mock.calls[0]?.[2] ?? {};
    expect(opts.windowsHide).toBe(true);
    expect(opts.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    expect(opts.shell).toBe(false);
    expect(opts.detached).toBe(true);
    expect(result.processGroupId).toBe(4242);
  });
});
