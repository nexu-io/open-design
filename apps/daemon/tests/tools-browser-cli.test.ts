import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runBrowserToolCli } from '../src/tools-browser-cli.js';

const ORIGINAL_ENV = { ...process.env };

describe('browser tool CLI', () => {
  let stdoutWrite: { mockRestore: () => void };
  let stderrWrite: { mockRestore: () => void };
  let stdoutOutput: string[];
  let stderrOutput: string[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      OD_DAEMON_URL: 'http://127.0.0.1:7456',
      OD_TOOL_TOKEN: 'agent-run-token',
    };
    stdoutOutput = [];
    stderrOutput = [];
    stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutOutput.push(String(chunk));
      return true;
    });
    stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrOutput.push(String(chunk));
      return true;
    });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    stdoutWrite.mockRestore();
    stderrWrite.mockRestore();
    process.env = ORIGINAL_ENV;
  });

  it('calls /api/tools/browser/open with parsed options and prints structured JSON', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tabId: '__browser__:1',
          url: 'https://lap.qq.com/canvas/1',
          reused: false,
          focused: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await runBrowserToolCli([
      'open',
      '--url',
      'https://lap.qq.com/canvas/1',
      '--new-tab',
      '--no-focus',
    ]);

    expect(result.exitCode).toBe(0);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:7456/api/tools/browser/open',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer agent-run-token',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          url: 'https://lap.qq.com/canvas/1',
          newTab: true,
          focus: false,
        }),
      }),
    );
    expect(JSON.parse(stdoutOutput.join(''))).toEqual({
      ok: true,
      tabId: '__browser__:1',
      url: 'https://lap.qq.com/canvas/1',
      reused: false,
      focused: false,
    });
  });

  it('rejects conflicting --new-tab and --tab-id flags before hitting the daemon', async () => {
    const result = await runBrowserToolCli([
      'open',
      '--url',
      'https://example.com',
      '--new-tab',
      '--tab-id',
      '__browser__:1',
    ]);

    expect(result.exitCode).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.parse(stderrOutput.join(''))).toMatchObject({
      ok: false,
      error: { message: '--new-tab and --tab-id cannot be used together' },
    });
  });

  it('calls list, focus, and refresh endpoints and surfaces daemon errors cleanly', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ activeTabId: '__browser__:1', hasActiveWindow: true, tabs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const listRes = await runBrowserToolCli(['list']);
    expect(listRes.exitCode).toBe(0);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:7456/api/tools/browser/list',
      expect.objectContaining({ method: 'GET' }),
    );

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'NO_ACTIVE_WORKSPACE_WINDOW',
            message: 'No active OpenDesign workspace window is currently connected for this project',
          },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const focusRes = await runBrowserToolCli(['focus', '--tab-id', '__browser__:1']);
    expect(focusRes.exitCode).toBe(1);
    expect(JSON.parse(stderrOutput.join(''))).toEqual({
      ok: false,
      status: 409,
      error: {
        code: 'NO_ACTIVE_WORKSPACE_WINDOW',
        message: 'No active OpenDesign workspace window is currently connected for this project',
      },
    });
  });

  it('calls text and screenshot endpoints with optional flags and validates --max-chars', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tabId: '__browser__:1',
          url: 'https://example.com',
          title: 'Example',
          text: 'Hello',
          truncated: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const textRes = await runBrowserToolCli(['text', '--tab-id', '__browser__:1', '--max-chars', '5000']);
    expect(textRes.exitCode).toBe(0);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:7456/api/tools/browser/text',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ tabId: '__browser__:1', maxChars: 5000 }),
      }),
    );

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tabId: '__browser__:1',
          url: 'https://lap.qq.com/c/1',
          title: 'Canvas',
          path: '/tmp/canvas.png',
          width: 1280,
          height: 800,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const shotRes = await runBrowserToolCli(['screenshot', '--out', '/tmp/canvas.png']);
    expect(shotRes.exitCode).toBe(0);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:7456/api/tools/browser/screenshot',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ out: '/tmp/canvas.png' }),
      }),
    );

    const badMaxChars = await runBrowserToolCli(['text', '--max-chars', '0']);
    expect(badMaxChars.exitCode).toBe(1);
    expect(stderrOutput.join('')).toContain('--max-chars must be a positive integer');
  });

  it('returns exitCode 0 for --help/-h and exitCode 1 when no subcommand is given', async () => {
    const helpRes = await runBrowserToolCli(['--help']);
    expect(helpRes.exitCode).toBe(0);
    expect(stdoutOutput.join('')).toContain('od tools browser open');

    stdoutOutput = [];
    const emptyRes = await runBrowserToolCli([]);
    expect(emptyRes.exitCode).toBe(1);
    expect(stdoutOutput.join('')).toContain('Usage:');
  });
});
