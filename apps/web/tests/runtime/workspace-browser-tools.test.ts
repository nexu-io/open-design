// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { BrandBrowserHandle } from '../../src/runtime/brand-browser-bridge';
import {
  buildWorkspaceBrowserTextScript,
  executeWorkspaceBrowserToolCommand,
  type WorkspaceBrowserCallbackBody,
} from '../../src/runtime/workspace-browser-tools';

describe('buildWorkspaceBrowserTextScript', () => {
  it('extracts visible text while skipping script/style/password inputs and reporting canvas presence', () => {
    document.title = 'Test Workspace Page';
    document.body.innerHTML = `
      <style>.hidden { display: none; }</style>
      <script>window.__secret = "should-not-appear";</script>
      <main>
        <h1>Project Canvas</h1>
        <p>Visible summary paragraph.</p>
        <input type="password" value="super-secret-password" />
        <div hidden>Hidden node text</div>
        <span aria-hidden="true">Screen reader hidden</span>
        <canvas width="400" height="300"></canvas>
      </main>
    `;

    const script = buildWorkspaceBrowserTextScript(20_000);
    // eslint-disable-next-line no-eval
    const result = (0, eval)(script) as {
      title: string;
      url: string;
      text: string;
      truncated: boolean;
      hasCanvas: boolean;
    };

    expect(result.title).toBe('Test Workspace Page');
    expect(result.text).toContain('Project Canvas');
    expect(result.text).toContain('Visible summary paragraph.');
    expect(result.text).not.toContain('should-not-appear');
    expect(result.text).not.toContain('super-secret-password');
    expect(result.text).not.toContain('Hidden node text');
    expect(result.text).not.toContain('Screen reader hidden');
    expect(result.truncated).toBe(false);
    expect(result.hasCanvas).toBe(true);
  });

  it('truncates extracted text to maxChars and sets truncated=true', () => {
    document.body.innerHTML = `<p>${'A'.repeat(200)}</p>`;
    const script = buildWorkspaceBrowserTextScript(50);
    // eslint-disable-next-line no-eval
    const result = (0, eval)(script) as { text: string; truncated: boolean };
    expect(result.text.length).toBeLessThanOrEqual(50);
    expect(result.truncated).toBe(true);
  });
});

describe('executeWorkspaceBrowserToolCommand', () => {
  it('focuses tab before capturing viewport screenshot and posts result back', async () => {
    const submitted: WorkspaceBrowserCallbackBody[] = [];
    const focusTab = vi.fn();
    const handle: BrandBrowserHandle = {
      isDesktopWebview: true,
      getURL: () => 'https://lap.qq.com/canvas/1',
      getTitle: () => 'LightAI Canvas',
      isBlank: () => false,
      executeJavaScript: () => null,
      captureViewportSnapshot: vi.fn(async () => ({
        dataUrl: 'data:image/png;base64,AAAA',
        width: 1200,
        height: 800,
      })),
    };

    await executeWorkspaceBrowserToolCommand({
      projectId: 'p1',
      event: {
        type: 'workspace-browser-command',
        projectId: 'p1',
        action: 'screenshot',
        tabId: '__browser__:1',
        url: 'https://lap.qq.com/canvas/1',
        focus: true,
        requestId: 'req-shot-1',
        format: 'png',
        nonce: 1001,
      },
      focusTab,
      getBrowserHandle: () => handle,
      submitResult: async (_pid, body) => {
        submitted.push(body);
      },
      wait: async () => {},
      waitForRepaint: async () => {},
    });

    expect(focusTab).toHaveBeenCalledWith('__browser__:1', 'https://lap.qq.com/canvas/1', 1001);
    expect(submitted).toEqual([
      {
        requestId: 'req-shot-1',
        ok: true,
        data: {
          url: 'https://lap.qq.com/canvas/1',
          title: 'LightAI Canvas',
          dataUrl: 'data:image/png;base64,AAAA',
          width: 1200,
          height: 800,
        },
      },
    ]);
  });

  it('reports clear errors for blank tabs and non-desktop webviews', async () => {
    const submitted: WorkspaceBrowserCallbackBody[] = [];

    const blankHandle: BrandBrowserHandle = {
      // Blank tabs do not mount a <webview>, so isDesktopWebview is false even
      // in the desktop app; the tool must still report BROWSER_TAB_BLANK (409)
      // instead of misreporting DESKTOP_WEBVIEW_REQUIRED (501).
      isDesktopWebview: false,
      getURL: () => 'about:blank',
      isBlank: () => true,
      executeJavaScript: () => null,
    };

    await executeWorkspaceBrowserToolCommand({
      projectId: 'p1',
      event: {
        type: 'workspace-browser-command',
        projectId: 'p1',
        action: 'text',
        tabId: '__browser__:1',
        focus: false,
        requestId: 'req-blank',
        nonce: 1002,
      },
      focusTab: vi.fn(),
      getBrowserHandle: () => blankHandle,
      submitResult: async (_pid, body) => {
        submitted.push(body);
      },
      wait: async () => {},
      waitForRepaint: async () => {},
    });

    expect(submitted[0]).toMatchObject({
      requestId: 'req-blank',
      ok: false,
      error: { code: 'BROWSER_TAB_BLANK' },
    });

    const webOnlyHandle: BrandBrowserHandle = {
      isDesktopWebview: false,
      getURL: () => 'https://example.com',
      isBlank: () => false,
      executeJavaScript: () => null,
    };

    await executeWorkspaceBrowserToolCommand({
      projectId: 'p1',
      event: {
        type: 'workspace-browser-command',
        projectId: 'p1',
        action: 'text',
        tabId: '__browser__:1',
        focus: false,
        requestId: 'req-webonly',
        nonce: 1003,
      },
      focusTab: vi.fn(),
      getBrowserHandle: () => webOnlyHandle,
      submitResult: async (_pid, body) => {
        submitted.push(body);
      },
      wait: async () => {},
      waitForRepaint: async () => {},
    });

    expect(submitted[1]).toMatchObject({
      requestId: 'req-webonly',
      ok: false,
      error: { code: 'DESKTOP_WEBVIEW_REQUIRED' },
    });
  });

  it('waits for webview isLoading() to finish before capturing text or screenshot', async () => {
    const submitted: WorkspaceBrowserCallbackBody[] = [];
    const waitCalls: number[] = [];
    let loadingChecks = 0;

    const handle: BrandBrowserHandle = {
      isDesktopWebview: true,
      getURL: () => 'https://example.com/slow',
      getTitle: () => 'Slow Page',
      isBlank: () => false,
      isLoading: () => {
        loadingChecks += 1;
        return loadingChecks <= 2;
      },
      executeJavaScript: vi.fn(async () => ({
        title: 'Slow Page',
        url: 'https://example.com/slow',
        text: 'Loaded content',
        truncated: false,
        hasCanvas: false,
      })) as BrandBrowserHandle['executeJavaScript'],
    };

    await executeWorkspaceBrowserToolCommand({
      projectId: 'p1',
      event: {
        type: 'workspace-browser-command',
        projectId: 'p1',
        action: 'text',
        tabId: '__browser__:1',
        focus: false,
        requestId: 'req-loading',
        nonce: 1004,
      },
      focusTab: vi.fn(),
      getBrowserHandle: () => handle,
      submitResult: async (_pid, body) => {
        submitted.push(body);
      },
      wait: async (ms) => {
        waitCalls.push(ms);
      },
      waitForRepaint: async () => {},
    });

    expect(loadingChecks).toBe(3);
    expect(waitCalls).toHaveLength(2);
    expect(submitted[0]).toMatchObject({
      requestId: 'req-loading',
      ok: true,
      data: { text: 'Loaded content' },
    });
  });
});
