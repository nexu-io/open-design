import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  execFileMock,
  listProcessSnapshotsMock,
  stopProcessesMock,
} = vi.hoisted(() => ({
  execFileMock: vi.fn(),
  listProcessSnapshotsMock: vi.fn(),
  stopProcessesMock: vi.fn(),
}));

vi.mock('node:child_process', () => ({ execFile: execFileMock }));
vi.mock('@open-design/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@open-design/platform')>(),
  listProcessSnapshots: listProcessSnapshotsMock,
  stopProcesses: stopProcessesMock,
}));

import { createVelaCliCollabClient } from '../../src/collab/vela-cli-collab-client.js';
import type { CollabCloudComment } from '@open-design/contracts';
import * as diagnosticEvidence from '../../src/services/diagnostics-evidence.js';
import { redactVelaCommandError, runVelaCommand } from '../../src/integrations/vela-command.js';
import {
  runVelaResourceBatchCommand,
  runVelaResourceCommand,
} from '../../src/collab/vela-cli-resource-adapter.js';

function stoppedResult(
  matchedPids: number[],
  forcedPids: number[] = [],
) {
  return {
    alreadyStopped: false,
    forcedPids,
    matchedPids,
    remainingPids: [],
    stoppedPids: matchedPids,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('runVelaCommand', () => {
  it('records team-list failures with the actual child proxy environment without changing the rejection', async () => {
    const record = vi.spyOn(diagnosticEvidence, 'recordDiagnosticFailure').mockImplementation(() => undefined);
    const failure = Object.assign(new Error('upstream failed'), { code: 'ETIMEDOUT' });
    execFileMock.mockImplementation((_command: string, _args: string[], _options: unknown, callback: (error: Error) => void) => {
      callback(failure);
      return { pid: 4321 };
    });
    await expect(runVelaCommand(['team-projects', 'list'], { env: {
      VELA_BIN: process.execPath, OD_DATA_DIR: '', VELA_WORKSPACE_ID: 'team-1', HTTPS_PROXY: 'http://localhost:7890',
    } })).rejects.toBe(failure);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({
      source: 'team-projects', error: failure, workspaceId: 'team-1', env: expect.objectContaining({ HTTPS_PROXY: 'http://localhost:7890' }),
    }));
  });

  beforeEach(() => {
    execFileMock.mockReset();
    listProcessSnapshotsMock.mockReset();
    stopProcessesMock.mockReset();
    listProcessSnapshotsMock.mockResolvedValue([]);
    stopProcessesMock.mockResolvedValue(stoppedResult([4321]));
    execFileMock.mockImplementation(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (error: Error | null, stdout: string) => void,
      ) => {
        callback(null, '{"ok":true}\n');
        return { pid: 4321 };
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('OPEND-3520: redacts identity flag values from a failed command without hiding the upstream status', async () => {
    const failure = Object.assign(
      new Error(
        'Command failed: /bin/vela presence heartbeat p1 --client-id m1 --display-name 张 三'
          + ' --activity-json {"file":"secret-plan.html"}'
          + '\nError: API request failed with status 404: not_found',
      ),
      {
        code: 1,
        cmd: '/bin/vela presence heartbeat p1 --client-id m1 --display-name 张 三 --activity-json {"file":"secret-plan.html"}',
      },
    );
    execFileMock.mockImplementation((_command: string, _args: string[], _options: unknown, callback: (error: Error) => void) => {
      callback(failure);
      return { pid: 4321 };
    });
    const rejection = await runVelaCommand(
      ['presence', 'heartbeat', 'p1', '--client-id', 'm1', '--display-name', '张 三',
        '--activity-json', '{"file":"secret-plan.html"}'],
      { env: { VELA_BIN: process.execPath, OD_DATA_DIR: '' } },
    ).then(
      () => { throw new Error('expected the command to reject'); },
      (error: unknown) => error as Error & { cmd?: string },
    );
    expect(rejection).toBe(failure);
    for (const text of [rejection.message, rejection.cmd ?? '']) {
      expect(text).not.toContain('张 三');
      expect(text).not.toContain('secret-plan.html');
      expect(text).toContain('--display-name [REDACTED]');
    }
    expect(rejection.message).toContain('API request failed with status 404');
  });

  it('uses the configured AMR binary and feature-test login profile', async () => {
    const stdout = await runVelaCommand(['resource', 'head', 'project-1'], {
      env: {
        ...process.env,
        VELA_BIN: process.execPath,
        OPEN_DESIGN_AMR_PROFILE: 'feature-test',
        OD_DATA_DIR: '',
      },
    });

    expect(stdout).toBe('{"ok":true}\n');
    const [command, args, options] = execFileMock.mock.calls[0] as [
      string,
      string[],
      { env: NodeJS.ProcessEnv },
    ];
    expect(command).toBe(process.execPath);
    expect(args).toEqual(['resource', 'head', 'project-1']);
    expect(options.env.VELA_PROFILE).toBe('feature-test');
    expect(options.env.AMR_CLIENT_SOURCE).toBe('open_design');
  });

  it('delivers successful stderr diagnostics without changing stdout', async () => {
    const onStderr = vi.fn(() => {
      throw new Error('diagnostic observer failed');
    });
    execFileMock.mockImplementationOnce(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (
          error: Error | null,
          stdout: string,
          stderr: string,
        ) => void,
      ) => {
        callback(
          null,
          '{"version":3}\n',
          '{"event":"resource_pull_profile","schemaVersion":1}\n',
        );
        return { pid: 4321 };
      },
    );

    await expect(
      runVelaCommand(['resource', 'pull', 'project-1'], {
        env: {
          ...process.env,
          VELA_BIN: process.execPath,
          OD_DATA_DIR: '',
        },
        onStderr,
      }),
    ).resolves.toBe('{"version":3}\n');
    expect(onStderr).toHaveBeenCalledWith(
      '{"event":"resource_pull_profile","schemaVersion":1}\n',
    );
  });

  it('streams batch request JSON over stdin instead of the command line', async () => {
    const stdin = { on: vi.fn(), end: vi.fn() };
    execFileMock.mockImplementationOnce(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (error: Error | null, stdout: string) => void,
      ) => {
        callback(null, '{"results":[]}\n');
        return { pid: 4321, stdin };
      },
    );
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');

    await runVelaResourceBatchCommand(
      [{
        key: 'plugin-1',
        kind: 'plugin',
        resourceId: 'hub-plugin-1',
        dir: '/staging/plugin-1',
        ref: 'published',
      }],
      'workspace-1',
    );

    expect(execFileMock.mock.calls[0]?.[1]).toEqual([
      'resource',
      'pull-batch',
      '--requests-file',
      '-',
      '--json',
    ]);
    expect(stdin.end).toHaveBeenCalledWith(JSON.stringify({
      requests: [{
        key: 'plugin-1',
        kind: 'plugin',
        resourceId: 'hub-plugin-1',
        dir: '/staging/plugin-1',
        ref: 'published',
      }],
    }));
    const options = execFileMock.mock.calls[0]?.[2] as {
      env: NodeJS.ProcessEnv;
    };
    expect(options.env.VELA_WORKSPACE_ID).toBe('workspace-1');
  });

  it('keeps the Settings-backed AMR binary authoritative over inherited VELA_BIN', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'od-vela-command-'));
    try {
      writeFileSync(
        path.join(dataDir, 'app-config.json'),
        JSON.stringify({
          agentCliEnv: { amr: { VELA_BIN: process.execPath } },
        }),
      );

      await runVelaCommand(['team-projects', 'list'], {
        env: {
          ...process.env,
          VELA_BIN: '/missing/inherited/vela',
          OD_DATA_DIR: dataDir,
        },
      });

      expect(execFileMock.mock.calls[0]?.[0]).toBe(process.execPath);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('lets explicit per-command configuration override inherited resolution', async () => {
    await runVelaCommand(['billing', 'summary'], {
      env: {
        ...process.env,
        VELA_BIN: '/missing/inherited/vela',
        OD_DATA_DIR: '',
      },
      configuredEnv: { VELA_BIN: process.execPath },
    });

    expect(execFileMock.mock.calls[0]?.[0]).toBe(process.execPath);
  });

  it('hard-terminates an ignored-SIGTERM process tree before rejecting a deadline', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let callback!: (error: Error | null, stdout: string) => void;
    execFileMock.mockImplementation(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        complete: (error: Error | null, stdout: string) => void,
      ) => {
        callback = complete;
        return { pid: 4321 };
      },
    );
    listProcessSnapshotsMock.mockResolvedValue([
      { command: 'vela', pid: 4321, ppid: 1 },
      { command: 'vela-worker', pid: 4322, ppid: 4321 },
    ]);
    const stopped = deferred<ReturnType<typeof stoppedResult>>();
    stopProcessesMock.mockReturnValue(stopped.promise);

    const command = runVelaCommand(['resource', 'pull', 'project-1'], {
      env: {
        ...process.env,
        VELA_BIN: process.execPath,
        OD_DATA_DIR: '',
      },
      timeoutMs: 50,
      terminationGraceMs: 25,
    });
    const rejected = vi.fn();
    void command.catch(rejected);

    await vi.advanceTimersByTimeAsync(50);
    expect(stopProcessesMock).toHaveBeenCalledWith([4322, 4321], {
      termGraceMs: 25,
      killGraceMs: 25,
    });
    callback(new Error('terminated'), '');
    await Promise.resolve();
    expect(rejected).not.toHaveBeenCalled();

    stopped.resolve(stoppedResult([4322, 4321], [4322, 4321]));
    await expect(command).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      name: 'TimeoutError',
    });
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'phase=completed reason=timeout timeoutMs=50 childPid=4321 forced=2 remaining=0',
      ),
    );
  });

  it('settles only once when callback, abort, and timeout race', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const controller = new AbortController();
    let callback!: (error: Error | null, stdout: string) => void;
    execFileMock.mockImplementation(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        complete: (error: Error | null, stdout: string) => void,
      ) => {
        callback = complete;
        return { pid: 4321 };
      },
    );
    const stopped = deferred<ReturnType<typeof stoppedResult>>();
    stopProcessesMock.mockReturnValue(stopped.promise);

    const command = runVelaCommand(['resource', 'pull', 'project-1'], {
      env: {
        ...process.env,
        VELA_BIN: process.execPath,
        OD_DATA_DIR: '',
      },
      timeoutMs: 50,
      signal: controller.signal,
    });
    const fulfilled = vi.fn();
    const rejected = vi.fn();
    void command.then(fulfilled, rejected);

    await vi.advanceTimersByTimeAsync(50);
    controller.abort(new Error('late abort'));
    callback(null, '{"version":2}\n');
    await Promise.resolve();
    expect(stopProcessesMock).toHaveBeenCalledTimes(1);
    expect(fulfilled).not.toHaveBeenCalled();
    expect(rejected).not.toHaveBeenCalled();

    stopped.resolve(stoppedResult([4321]));
    await expect(command).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      name: 'TimeoutError',
    });
    expect(fulfilled).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it('aborts before spawn without launching a child', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));

    await expect(runVelaCommand(['resource', 'pull', 'project-1'], {
      env: {
        ...process.env,
        VELA_BIN: process.execPath,
        OD_DATA_DIR: '',
      },
      signal: controller.signal,
    })).rejects.toMatchObject({
      code: 'ABORT_ERR',
      name: 'AbortError',
    });
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('waits for confirmed termination when an active command is aborted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const controller = new AbortController();
    let callback!: (error: Error | null, stdout: string) => void;
    execFileMock.mockImplementation(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        complete: (error: Error | null, stdout: string) => void,
      ) => {
        callback = complete;
        return { pid: 4321 };
      },
    );
    const stopped = deferred<ReturnType<typeof stoppedResult>>();
    stopProcessesMock.mockReturnValue(stopped.promise);
    const command = runVelaCommand(['resource', 'pull', 'project-1'], {
      env: {
        ...process.env,
        VELA_BIN: process.execPath,
        OD_DATA_DIR: '',
      },
      signal: controller.signal,
    });
    const rejected = vi.fn();
    void command.catch(rejected);

    controller.abort(new Error('cancelled'));
    callback(null, '{"version":2}\n');
    await Promise.resolve();
    expect(rejected).not.toHaveBeenCalled();

    stopped.resolve(stoppedResult([4321]));
    await expect(command).rejects.toMatchObject({
      code: 'ABORT_ERR',
      name: 'AbortError',
    });
  });

  it('bounds pulls at 30s, batch pulls at 2 minutes, metadata at 60s, and pushes at 10 minutes', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');
    let callback!: (error: Error | null, stdout: string) => void;
    execFileMock.mockImplementation(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        complete: (error: Error | null, stdout: string) => void,
      ) => {
        callback = complete;
        return { pid: 4321 };
      },
    );

    // A head that answers within its metadata budget resolves normally…
    const head = runVelaResourceCommand([
      'head',
      'resource-1',
      '--ref',
      'published',
      '--json',
    ], 'workspace-1');
    await vi.advanceTimersByTimeAsync(59_999);
    expect(stopProcessesMock).not.toHaveBeenCalled();
    callback(null, '{"version":1}\n');
    await expect(head).resolves.toBe('{"version":1}\n');

    // …while a wedged head is reaped right at the 60s budget.
    const wedgedHead = runVelaResourceCommand([
      'head',
      'resource-1',
      '--ref',
      'published',
      '--json',
    ], 'workspace-1');
    const wedgedHeadRejection = expect(wedgedHead).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(stopProcessesMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stopProcessesMock).toHaveBeenCalledTimes(1);
    await wedgedHeadRejection;

    // A wedged push gets the slow-uplink budget: reaped at 10 minutes, so a
    // hung CLI can no longer pin the scheduler's in-flight publish forever.
    const push = runVelaResourceCommand([
      'push',
      'project',
      'resource-1',
      '/tmp/project-1',
      '--ref',
      'published',
      '--json',
    ], 'workspace-1');
    const pushRejection = expect(push).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(599_999);
    expect(stopProcessesMock).toHaveBeenCalledTimes(1); // still only the wedged head
    await vi.advanceTimersByTimeAsync(1);
    expect(stopProcessesMock).toHaveBeenCalledTimes(2);
    await pushRejection;

    // Pull keeps its original 30s materialization budget.
    const pull = runVelaResourceCommand([
      'pull',
      'project',
      'resource-1',
      '/tmp/project-1',
      '--ref',
      'published',
      '--json',
    ], 'workspace-1');
    const pullRejection = expect(pull).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(stopProcessesMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(stopProcessesMock).toHaveBeenCalledTimes(3);
    await pullRejection;

    // A batch amortizes work across many destinations, so it gets a larger
    // aggregate budget without becoming unbounded.
    const batch = runVelaResourceBatchCommand(
      [{
        key: 'plugin-1',
        kind: 'plugin',
        resourceId: 'resource-1',
        dir: '/tmp/plugin-1',
        ref: 'published',
      }],
      'workspace-1',
    );
    const batchRejection = expect(batch).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(119_999);
    expect(stopProcessesMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(stopProcessesMock).toHaveBeenCalledTimes(4);
    await batchRejection;

    // The budgets ride the daemon's confirmed-kill deadline timer, never
    // execFile's own timeout/signal plumbing.
    const options = execFileMock.mock.calls[0]?.[2] as {
      timeout?: number;
      signal?: AbortSignal;
    };
    expect(options.timeout).toBeUndefined();
    expect(options.signal).toBeUndefined();
  });

  it.each([
    ['{"error":"stopped","status":410,"errorCode":"SHARE_STOPPED"}', 410, 'SHARE_STOPPED'],
    ['{"error":"stopped","status":500,"errorCode":"SHARE_STOPPED"}', 500, 'SHARE_STOPPED'],
    ['{"error":"stopped","status":410,"errorCode":"OTHER"}', 410, 'OTHER'],
    ['{"error":"stopped","errorCode":"SHARE_STOPPED"}', null, 'SHARE_STOPPED'],
    ['SHARE_STOPPED status 410', undefined, undefined],
    ['{"error":"stopped","status":"410","errorCode":"SHARE_STOPPED"}', null, 'SHARE_STOPPED'],
    ['', undefined, undefined],
  ])('maps only validated comment failure JSON: %s', async (stdout, status, code) => {
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');
    execFileMock.mockImplementationOnce((_bin, _args, _opts, callback) => {
      callback(new Error('network or CLI failure'), stdout, 'SHARE_STOPPED');
      return { pid: 4321 };
    });
    const error = await createVelaCliCollabClient().pushComment('w1', 'p1', {} as CollabCloudComment).catch(e => e);
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(status);
    expect(error.code).toBe(code);
  });

  it('writes the complete large Unicode comment to stdin, never argv', async () => {
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');
    const stdin = { on: vi.fn(), end: vi.fn() };
    execFileMock.mockImplementationOnce((_bin, _args, _opts, callback) => {
      callback(null, '{"seq":7}'); return { pid: 4321, stdin };
    });
    const comment = { body: '中文 🙂 spaces\n'.repeat(10000) } as unknown as CollabCloudComment;
    await expect(createVelaCliCollabClient().pushComment('w1', 'p1', comment)).resolves.toEqual({ seq: 7 });
    expect(execFileMock.mock.calls[0]?.[1]).toEqual(['collab', 'comment', 'push', 'p1', '--comment-file', '-']);
    expect(stdin.end).toHaveBeenCalledWith(JSON.stringify(comment));
  });

  it.each(['push', 'pull'])('terminates a wedged comment %s before rejecting', async (operation) => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');
    execFileMock.mockImplementation(() => ({ pid: 4321 }));
    const client = createVelaCliCollabClient();
    const command = operation === 'push' ? client.pushComment('w1', 'p1', {} as CollabCloudComment) : client.pullComments('w1', 'p1', 0);
    const rejected = expect(command).rejects.toMatchObject({ name: 'TimeoutError', code: 'ETIMEDOUT' });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(stopProcessesMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stopProcessesMock).toHaveBeenCalledTimes(1);
    await rejected;
  });

  it('enables Vela pull profiling only behind the OD opt-in', async () => {
    vi.stubEnv('OD_COLLAB_PULL_PROFILE', '1');
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    execFileMock.mockImplementationOnce(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (
          error: Error | null,
          stdout: string,
          stderr: string,
        ) => void,
      ) => {
        callback(
          null,
          '{"version":3}\n',
          `${JSON.stringify({
            event: 'resource_pull_profile',
            schemaVersion: 1,
            startedAt: '2026-07-26T00:00:00.000Z',
            finishedAt: '2026-07-26T00:00:02.500Z',
            success: true,
            kind: 'project',
            resourceId: 'project-content-project-1',
            ref: 'published',
            totalMs: 2500,
            phases: [],
          })}\n`,
        );
        return { pid: 4321 };
      },
    );

    await expect(
      runVelaResourceCommand([
        'pull',
        'project',
        'project-content-project-1',
        '/tmp/project-1',
        '--ref',
        'published',
        '--json',
      ], 'workspace-1'),
    ).resolves.toBe('{"version":3}\n');

    const options = execFileMock.mock.calls[0]?.[2] as {
      env: NodeJS.ProcessEnv;
    };
    expect(options.env.VELA_RESOURCE_PULL_PROFILE).toBe('1');
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('"phase":"vela-child-done"'),
    );
  });

  it('does not force Vela profiling or log stderr by default', async () => {
    vi.stubEnv('OD_COLLAB_PULL_PROFILE', '');
    vi.stubEnv('VELA_RESOURCE_PULL_PROFILE', '');
    vi.stubEnv('VELA_BIN', process.execPath);
    vi.stubEnv('OD_DATA_DIR', '');
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    execFileMock.mockImplementationOnce(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (
          error: Error | null,
          stdout: string,
          stderr: string,
        ) => void,
      ) => {
        callback(
          null,
          '{"version":3}\n',
          '{"event":"resource_pull_profile","schemaVersion":1}\n',
        );
        return { pid: 4321 };
      },
    );

    await runVelaResourceCommand([
      'pull',
      'project',
      'project-content-project-1',
      '/tmp/project-1',
      '--ref',
      'published',
      '--json',
    ], 'workspace-1');

    const options = execFileMock.mock.calls[0]?.[2] as {
      env: NodeJS.ProcessEnv;
    };
    expect(options.env.VELA_RESOURCE_PULL_PROFILE).not.toBe('1');
    expect(info).not.toHaveBeenCalled();
  });
});

describe('redactVelaCommandError', () => {
  const failedCommand = (args: readonly string[]): Error & { cmd?: string; stderr?: string } => {
    const line = ['vela', ...args].join(' ');
    const error = new Error(`Command failed: ${line}`) as Error & { cmd?: string; stderr?: string };
    error.cmd = line;
    error.stderr = 'API request failed with status 422';
    return error;
  };

  const redactedTexts = (error: Error & { cmd?: string }): string[] => [
    error.message,
    error.cmd ?? '',
    error.stack ?? '',
  ];

  it('redacts a --prompt value in the spaced form from message, cmd and stack', () => {
    const args = ['media', 'image', 'gen', '--prompt', 'a private photo of a cat', '--model', 'vela-3', '--json'];
    const error = failedCommand(args);

    redactVelaCommandError(error, args);

    for (const text of redactedTexts(error)) {
      expect(text).not.toContain('private photo');
      expect(text).toContain('--prompt [REDACTED]');
    }
    expect(error.message).toContain('--model vela-3');
  });

  it('redacts --prompt and --ref values in the equals form from message, cmd and stack', () => {
    const args = ['media', 'video', 'gen', '--prompt=a sunset over the harbour', '--ref=/Users/ana/Pictures/ref one.png', '--json'];
    const error = failedCommand(args);

    redactVelaCommandError(error, args);

    for (const text of redactedTexts(error)) {
      expect(text).not.toContain('sunset over the harbour');
      expect(text).not.toContain('ref one.png');
      expect(text).toContain('--prompt=[REDACTED]');
      expect(text).toContain('--ref=[REDACTED]');
    }
  });

  it('redacts a --ref path in the spaced form from message, cmd and stack', () => {
    const args = ['media', 'video', 'gen', '--ref', '/Users/ana/Pictures/ref one.png', '--json'];
    const error = failedCommand(args);

    redactVelaCommandError(error, args);

    for (const text of redactedTexts(error)) {
      expect(text).not.toContain('ref one.png');
      expect(text).toContain('--ref [REDACTED]');
    }
  });

  it('redacts the image and first-frame paths the media flows pass', () => {
    const args = ['media', 'video', 'gen', '--image', '/Users/ana/Pictures/still.png', '--first-frame=/Users/ana/Pictures/frame.png', '--json'];
    const error = failedCommand(args);

    redactVelaCommandError(error, args);

    for (const text of redactedTexts(error)) {
      expect(text).not.toContain('still.png');
      expect(text).not.toContain('frame.png');
    }
  });

  it('leaves stderr alone so the failure keeps its classification signal', () => {
    const args = ['media', 'image', 'gen', '--prompt', 'a private photo of a cat', '--json'];
    const error = failedCommand(args);

    redactVelaCommandError(error, args);

    expect(error.stderr).toBe('API request failed with status 422');
  });
});
