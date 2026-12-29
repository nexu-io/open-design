// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudFileViewer } from '../../../packages/opendesign-studio/src/components/FileViewer';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import { installWorkbenchHost } from '../../../packages/opendesign-studio/src/platform/hosted-runtime';
import { createDesignCloudClient } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';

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

describe('Standalone CloudFileViewer native browser fullscreen', () => {
  it('renders browser fullscreen toggle on standalone Design page and syncs fullscreenchange', async () => {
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
        </OpenDesignLocaleProvider>,
      );
    });
    await flushUi();

    const fsBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-studio-fullscreen-toggle"]');
    expect(fsBtn).not.toBeNull();
    expect(fsBtn!.getAttribute('aria-label')).toBe('全屏');
    expect(fsBtn!.getAttribute('aria-pressed')).toBe('false');

    const section = container.querySelector('section')!;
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
    } finally {
      if (origFsEl) Object.defineProperty(document, 'fullscreenElement', origFsEl);
      else delete (document as unknown as Record<string, unknown>).fullscreenElement;
      document.exitFullscreen = origExitFs;
    }
  });
});
