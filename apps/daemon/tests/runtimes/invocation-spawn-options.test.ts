import os from 'node:os';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { execFileMock } = vi.hoisted(() => ({
  execFileMock: vi.fn(),
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFile: execFileMock };
});

import { execAgentFile } from '../../src/runtimes/invocation.js';

describe('execAgentFile execution options', () => {
  beforeEach(() => {
    execFileMock.mockReset();
    execFileMock.mockImplementation(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (error: Error | null, stdout: string, stderr: string) => void,
      ) => {
        callback(null, '1.0.0\n', '');
        return { pid: 1234 };
      },
    );
  });

  it('pins windowsHide while preserving probe defaults', async () => {
    await execAgentFile(process.execPath, ['--version']);

    const [, , opts] = execFileMock.mock.calls[0] as [string, string[], Record<string, unknown>];
    expect(opts.windowsHide).toBe(true);
    expect(opts.killSignal).toBe('SIGKILL');
    expect(opts.cwd).toBe(os.tmpdir());
  });

  it('keeps caller cwd, timeout and maxBuffer while pinning windowsHide', async () => {
    await execAgentFile(process.execPath, ['--version'], {
      cwd: os.tmpdir(),
      timeout: 1234,
      maxBuffer: 4096,
    });

    const [, , opts] = execFileMock.mock.calls[0] as [string, string[], Record<string, unknown>];
    expect(opts).toMatchObject({
      cwd: os.tmpdir(),
      timeout: 1234,
      maxBuffer: 4096,
      windowsHide: true,
    });
  });
});
