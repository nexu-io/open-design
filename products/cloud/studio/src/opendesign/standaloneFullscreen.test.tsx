// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudFileViewer } from '../../../packages/opendesign-studio/src/components/FileViewer';
import * as cloudExportImageModule from '../../../packages/opendesign-studio/src/runtime/cloud-export-image';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import { installWorkbenchHost } from '../../../packages/opendesign-studio/src/platform/hosted-runtime';
import { createDesignCloudClient } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { OpenDesignToolbarProvider } from './openDesignToolbar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

async function flushUi() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  installWorkbenchHost(undefined);
  vi.restoreAllMocks();
});

describe('CloudFileViewer fullscreen', () => {
  async function renderViewer() {
    const client = createDesignCloudClient('ws_1', undefined, 'mem_1');
    const project = {
      projectId: 'p_fs_standalone',
      workspaceId: 'ws_1',
      ownerMemberId: 'mem_1',
      visibility: 'private' as const,
      projectMode: 'editable' as const,
      isOwner: true,
      title: 'Standalone FS',
      description: '',
      templateId: null,
      entryPath: 'index.html',
      headRevision: '1',
      currentVersionId: 'v1',
      createdAt: '2026-12-22T00:00:00Z',
      updatedAt: '2026-12-22T00:00:00Z',
      capabilities: {
        canWrite: true,
        canComment: true,
        canFork: true,
        canRestoreVersion: true,
        canExport: true,
        canPublish: true,
        canStopShare: true,
        canManageProject: true,
      },
      filesManifest: [{ path: 'index.html', sizeBytes: 12, blobSha256: 'a'.repeat(64), contentType: 'text/html' }],
    };
    const controller = {
      mutating: false,
      setViewingFile: vi.fn(),
      setDirty: vi.fn(),
      readFileText: vi.fn(async () => '<html><body><h1>Standalone</h1></body></html>'),
      buildFileUrl: () => '/api/design/projects/p_fs_standalone/file',
      restoreVersion: vi.fn(),
    } as unknown as Parameters<typeof CloudFileViewer>[0]['controller'];
    const comments = {
      comments: [],
      previews: [],
      unreadCount: 0,
      openCount: 0,
      canComment: true,
      pending: false,
      save: vi.fn(),
      resolve: vi.fn(),
      reopen: vi.fn(),
      remove: vi.fn(),
      refresh: vi.fn(),
    } as unknown as Parameters<typeof CloudFileViewer>[0]['comments'];

    const container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <CloudFileViewer
              controller={controller}
              state={{
                project,
                headRevision: '1',
                remoteHeadRevision: '1',
                hasUnsavedChanges: false,
                conflict: false,
                busy: false,
                accessDenied: false,
                activeViewers: [],
              } as unknown as Parameters<typeof CloudFileViewer>[0]['state']}
              cloud={{ project, client }}
              fileName="index.html"
              onSelectFile={vi.fn()}
              source={false}
              onSourceChange={vi.fn()}
              comments={comments}
              onReload={vi.fn()}
            />
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );
    });
    await flushUi();

    const fsBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-studio-fullscreen-toggle"]');
    expect(fsBtn).not.toBeNull();
    expect(fsBtn!.getAttribute('aria-label')).toBe('全屏');
    expect(fsBtn!.getAttribute('aria-pressed')).toBe('false');

    const section = container.querySelector('section')!;
    return { section, button: fsBtn! };
  }

  it.each(['denied', 'unavailable'] as const)('fills the window when native fullscreen is %s and exits by button or Escape', async reason => {
    const { section, button } = await renderViewer();
    Object.defineProperty(section, 'requestFullscreen', {
      value: reason === 'denied' ? vi.fn().mockRejectedValue(new Error('Permission denied')) : undefined,
    });

    await act(async () => button.click());
    expect(section.hasAttribute('data-browser-fullscreen')).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('退出全屏');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await act(async () => button.click());
    expect(section.hasAttribute('data-browser-fullscreen')).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');

    await act(async () => button.click());
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(section.hasAttribute('data-browser-fullscreen')).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('全屏');
  });

  it('accepts Escape only from the active sandboxed preview while expanded in the window', async () => {
    const { section, button } = await renderViewer();
    section.requestFullscreen = vi.fn().mockRejectedValue(new Error('Permission denied'));
    const frame = section.appendChild(document.createElement('iframe'));
    frame.dataset.previewMode = 'interactive';
    const escape = async (source: Window, origin: string) => {
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { source, origin, data: { type: 'od:preview-escape' } }));
      });
    };

    await act(async () => button.click());
    await escape(window, 'null');
    await escape(frame.contentWindow!, 'https://example.org');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await escape(frame.contentWindow!, 'null');
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('renders browser fullscreen toggle on standalone Design page and syncs fullscreenchange', async () => {
    const tracked: Array<{ event: string; properties: Record<string, unknown> }> = [];
    installWorkbenchHost({
      embedded: false,
      theme: 'dark',
      apiPrefix: '',
      assetPrefix: '/',
      snapshot: () => ({ href: 'http://localhost/design', theme: 'dark', locale: 'zh-CN', locales: ['zh-CN'], account: { signedIn: true, email: null }, tokens: {} }),
      subscribe: () => () => {},
      navigate: async () => true,
      back: async () => true,
      setLeaveGuard: () => {},
      fetch: globalThis.fetch,
      track: (event, properties) => { tracked.push({ event, properties }); },
      setLocale: () => {},
      openSettings: () => {},
      signIn: () => {},
      storage: { migrationDaemonOrigin: () => null, read: async () => null, write: async () => {} },
    });
    const { section, button: fsBtn } = await renderViewer();
    let currentFullscreenEl: Element | null = null;
    const origFsEl = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    const origExitFs = document.exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => currentFullscreenEl,
    });
    const requestFullscreen = vi.fn(async () => {
      currentFullscreenEl = section;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    const exitFullscreen = vi.fn(async () => {
      currentFullscreenEl = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    section.requestFullscreen = requestFullscreen;
    document.exitFullscreen = exitFullscreen;

    try {
      await act(async () => { fsBtn!.click(); });
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(fsBtn!.getAttribute('aria-label')).toBe('退出全屏');
      expect(fsBtn!.getAttribute('aria-pressed')).toBe('true');

      await act(async () => { fsBtn!.click(); });
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      expect(fsBtn!.getAttribute('aria-label')).toBe('全屏');
      expect(fsBtn!.getAttribute('aria-pressed')).toBe('false');
      expect(tracked).toEqual([
        { event: 'element_clicked', properties: { page: 'studio', area: 'design_studio', element: 'fullscreen_toggle', work_id: 'p_fs_standalone', option_value: 'on' } },
        { event: 'element_clicked', properties: { page: 'studio', area: 'design_studio', element: 'fullscreen_toggle', work_id: 'p_fs_standalone', option_value: 'off' } },
      ]);
    } finally {
      if (origFsEl) Object.defineProperty(document, 'fullscreenElement', origFsEl);
      else delete (document as unknown as Record<string, unknown>).fullscreenElement;
      document.exitFullscreen = origExitFs;
    }
  });

  it('tracks PNG and JPG export clicks once per format selection without double-counting automatic downloads', async () => {
    const tracked: Array<{ event: string; properties: Record<string, unknown> }> = [];
    const exportSpy = vi.spyOn(cloudExportImageModule, 'runCloudBrowserExport').mockImplementation(
      async format => (format === 'png' ? 'Standalone.png' : 'Standalone.jpg'),
    );
    installWorkbenchHost({
      embedded: false,
      theme: 'dark',
      apiPrefix: '',
      assetPrefix: '/',
      snapshot: () => ({ href: 'http://localhost/design', theme: 'dark', locale: 'zh-CN', locales: ['zh-CN'], account: { signedIn: true, email: null }, tokens: {} }),
      subscribe: () => () => {},
      navigate: async () => true,
      back: async () => true,
      setLeaveGuard: () => {},
      fetch: globalThis.fetch,
      track: (event, properties) => { tracked.push({ event, properties }); },
      setLocale: () => {},
      openSettings: () => {},
      signIn: () => {},
      storage: { migrationDaemonOrigin: () => null, read: async () => null, write: async () => {} },
    });
    const { section } = await renderViewer();
    const openExportMenu = async () => {
      const trigger = [...section.querySelectorAll<HTMLButtonElement>('button')]
        .find(btn => btn.getAttribute('aria-label')?.includes('导出') || btn.textContent?.includes('导出'))!;
      expect(trigger).toBeTruthy();
      await act(async () => trigger.click());
      await flushUi();
    };

    await openExportMenu();
    const pngItem = document.querySelector<HTMLElement>('[data-testid="cloud-export-png"]')!;
    expect(pngItem).toBeTruthy();
    await act(async () => pngItem.click());
    await flushUi();

    await openExportMenu();
    const jpgItem = document.querySelector<HTMLElement>('[data-testid="cloud-export-jpg"]')!;
    expect(jpgItem).toBeTruthy();
    await act(async () => jpgItem.click());
    await flushUi();

    expect(exportSpy).toHaveBeenCalledTimes(2);
    expect(tracked).toEqual([
      { event: 'element_clicked', properties: { page: 'studio', area: 'design_studio', element: 'export_start', work_id: 'p_fs_standalone', option_value: 'png' } },
      { event: 'element_clicked', properties: { page: 'studio', area: 'design_studio', element: 'export_start', work_id: 'p_fs_standalone', option_value: 'jpg' } },
    ]);
  });
});
