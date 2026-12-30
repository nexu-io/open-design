// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { TvStudioPage } from '../motion/TvStudioPage';
import { clearAuthReturnExpectation } from '../motion/authRecoveryStore';
import { authPrefixes, mountAuthPrefix } from '../motion/publicBaseTestUtils';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { TvCanvasArtifactView } from './TvCanvasArtifactView';

let mockedAccount = {
  activeWorkspace: {
    id: 'ws-1',
    externalWorkspaceId: 'ws-ext-1',
    effectiveWriteAccess: 'writable' as 'writable' | 'read_only' | 'unknown' | undefined,
  },
};

vi.mock('../motion/AccountSettings', () => ({
  useAccountSummary: () => ({
    account: mockedAccount,
  }),
}));

let activeRoot: Root | null = null;
let activeContainer: HTMLDivElement | null = null;

function mountWithMessageCapture(node: React.ReactElement) {
  const messageListeners: Array<(event: MessageEvent) => void> = [];
  const origAdd = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation(((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (type === 'message' && typeof listener === 'function') {
      messageListeners.push(listener as (event: MessageEvent) => void);
    }
    return origAdd(type, listener, options);
  }) as typeof window.addEventListener);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  activeRoot = root;
  activeContainer = container;

  const emitMessage = (event: MessageEvent) => {
    act(() => {
      for (const listener of messageListeners) {
        listener(event);
      }
    });
  };
  return { container, emitMessage };
}

beforeEach(() => {
  setCachedCloudDisklessMode(true);
  mockedAccount = {
    activeWorkspace: {
      id: 'ws-1',
      externalWorkspaceId: 'ws-ext-1',
      effectiveWriteAccess: 'writable',
    },
  };
});

afterEach(() => {
  if (activeRoot) {
    act(() => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  if (activeContainer) {
    activeContainer.remove();
    activeContainer = null;
  }
  setCachedCloudDisklessMode(null);
  clearAuthReturnExpectation();
  vi.restoreAllMocks();
});

describe('TvCanvasArtifactView', () => {
  const canvasUrl = '/opentv-app/projects/proj-1/canvas/canvas-1?cloud=1&embed=studio';

  it('keeps the editor mounted for an empty agent canvas and offers retry until ready', () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      const { container, emitMessage } = mountWithMessageCapture(
        <I18nProvider>
          <TvCanvasArtifactView url={canvasUrl} title="Canvas" reloadKey={0}
            agentMedia={[]} onRetryCanvas={retry} />
        </I18nProvider>,
      );
      const frame = container.querySelector('iframe')!;
      const postMessage = vi.fn();
      const source = { postMessage } as unknown as Window;
      Object.defineProperty(frame, 'contentWindow', { configurable: true, value: source });
      expect(container.querySelector('[role="status"]')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(15000); });
      act(() => { container.querySelector<HTMLButtonElement>('[role="status"] button')!.click(); });
      expect(retry).toHaveBeenCalledOnce();
      const scope = { projectId: 'proj-1', canvasId: 'canvas-1', workspaceId: 'ws-ext-1' };
      emitMessage(new MessageEvent('message', {
        source, origin: location.origin, data: { ...scope, type: 'opentv:agent-canvas-ready' },
      }));
      expect(postMessage).toHaveBeenCalledWith({ ...scope, type: 'opentv:agent-media', media: [] }, location.origin);
      expect(container.querySelector('[role="status"]')).toBeNull();
      expect(container.querySelector('iframe')).toBe(frame);
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncs agent results and attachments only with the active workspace and canvas frame', () => {
    const onAgentAttach = vi.fn();
    const onAgentFocusResult = vi.fn();
    const media = [{ key: 'k', alternateKey: 'file', title: 'Still', type: 'image' as const, inputs: [] }];
    const { container, emitMessage } = mountWithMessageCapture(
      <I18nProvider>
        <TvCanvasArtifactView url={canvasUrl} title="Canvas" reloadKey={0}
          agentMedia={media} onAgentAttach={onAgentAttach}
          agentFocus={{ key: 'k', nonce: 8 }} onAgentFocusResult={onAgentFocusResult} />
      </I18nProvider>,
    );
    const postMessage = vi.fn();
    const source = { postMessage } as unknown as Window;
    Object.defineProperty(container.querySelector('iframe')!, 'contentWindow', { configurable: true, value: source });
    const scope = { projectId: 'proj-1', canvasId: 'canvas-1', workspaceId: 'ws-ext-1' };
    const send = (data: object, from = source) => emitMessage(new MessageEvent('message', {
      source: from, origin: location.origin, data: { ...scope, ...data },
    }));
    const ready = { type: 'opentv:agent-canvas-ready' };
    send({ ...ready, workspaceId: 'other' });
    send({ ...ready, projectId: 'other' });
    send(ready, window);
    expect(postMessage).not.toHaveBeenCalled();
    send(ready);
    expect(postMessage).toHaveBeenCalledWith({ ...scope, type: 'opentv:agent-media', media }, location.origin);
    expect(postMessage).toHaveBeenCalledWith({ ...scope, type: 'opentv:agent-focus', key: 'k', nonce: 8 }, location.origin);
    send({ type: 'opentv:agent-focus-result', nonce: 8, found: true, workspaceId: 'other' });
    expect(onAgentFocusResult).not.toHaveBeenCalled();
    send({ type: 'opentv:agent-focus-result', nonce: 8, found: true });
    expect(onAgentFocusResult).toHaveBeenCalledWith(8, true);
    send({ ...ready, savedKeys: ['k'] });
    expect(postMessage).toHaveBeenLastCalledWith({ ...scope, type: 'opentv:agent-media', media: [] }, location.origin);
    send({ ...ready, savedKeys: ['file'] });
    expect(postMessage).toHaveBeenLastCalledWith({ ...scope, type: 'opentv:agent-media', media: [] }, location.origin);
    send({ ...ready, savedKeys: ['other'] });
    expect(postMessage).toHaveBeenLastCalledWith({ ...scope, type: 'opentv:agent-media', media }, location.origin);
    const attach = { type: 'opentv:agent-attach', assets: [{ key: 'k' }] };
    send({ ...attach, canvasId: 'other' });
    send({ ...attach, assets: Array(21).fill({ key: 'k' }) });
    send(attach);
    expect(onAgentAttach).toHaveBeenCalledTimes(1);
    expect(onAgentAttach).toHaveBeenCalledWith(attach.assets);
    send({ ...attach, automatic: true });
    expect(onAgentAttach).toHaveBeenCalledWith(attach.assets, true);
  });

  it('renders iframe with pane=1 and handles opentv:attach-nodes and opentv:super-agent', () => {
    const onAttachTvContext = vi.fn();
    const onFocusComposer = vi.fn();

    const { container, emitMessage } = mountWithMessageCapture(
      <I18nProvider>
        <TvCanvasArtifactView
          url={canvasUrl}
          title="Episode 1 Canvas"
          reloadKey={0}
          artifact={{ id: 'art-tv-1', kind: 'web', title: 'Episode 1 Canvas', url: canvasUrl }}
          onAttachTvContext={onAttachTvContext}
          onFocusComposer={onFocusComposer}
        />
      </I18nProvider>,
    );

    const iframe = container.querySelector('iframe');
    expect(iframe).toBeTruthy();
    const src = new URL(iframe!.getAttribute('src')!, window.location.origin);
    expect(src.searchParams.get('cloud')).toBe('1');
    expect(src.searchParams.get('embed')).toBe('studio');
    expect(src.searchParams.get('pane')).toBe('1');

    const postMessageSpy = vi.fn();
    const fakeFrameWindow = { postMessage: postMessageSpy } as unknown as Window;
    Object.defineProperty(iframe!, 'contentWindow', {
      configurable: true,
      value: fakeFrameWindow,
    });

    // Cross-origin messages must be ignored
    emitMessage(
      new MessageEvent('message', {
        origin: 'https://evil.example',
        source: fakeFrameWindow,
        data: {
          type: 'opentv:attach-nodes',
          nodes: [{ id: 'n1', type: 'image', label: 'Shot 1' }],
        },
      }),
    );
    expect(onAttachTvContext).not.toHaveBeenCalled();

    // Valid same-origin opentv:attach-nodes attaches node context, focuses composer, and ACKs
    emitMessage(
      new MessageEvent('message', {
        origin: window.location.origin,
        source: fakeFrameWindow,
        data: {
          type: 'opentv:attach-nodes',
          handoffId: 'hoff-attach-1',
          projectId: 'proj-1',
          canvasId: 'canvas-1',
          nodes: [
            { id: 'n1', type: 'image', label: 'Shot 1', model: 'nano-banana-3', prompt: 'Neon alley' },
            { id: 'n2', type: 'video', label: 'Clip 1', model: 'happywan' },
          ],
        },
      }),
    );
    expect(onAttachTvContext).toHaveBeenCalledTimes(1);
    const attached = onAttachTvContext.mock.calls[0][0];
    expect(attached.kind).toBe('browser-annotation');
    expect(attached.annotation?.projectId).toBe('proj-1');
    expect(attached.annotation?.comment).toContain('Shot 1');
    expect(attached.annotation?.comment).toContain('Clip 1');
    expect(onFocusComposer).toHaveBeenCalledTimes(1);
    expect(postMessageSpy).toHaveBeenCalledWith(
      { type: 'opentv:super-agent-ack', handoffId: 'hoff-attach-1', ok: true },
      window.location.origin,
    );

    // Valid opentv:super-agent focuses composer and replies ACK
    emitMessage(
      new MessageEvent('message', {
        origin: window.location.origin,
        source: fakeFrameWindow,
        data: {
          type: 'opentv:super-agent',
          handoffId: 'hoff-chat-1',
          prompt: '',
          projectId: 'proj-1',
          canvasId: 'canvas-1',
        },
      }),
    );
    expect(onFocusComposer).toHaveBeenCalledTimes(2);
    expect(postMessageSpy).toHaveBeenCalledWith(
      { type: 'opentv:super-agent-ack', handoffId: 'hoff-chat-1', ok: true },
      window.location.origin,
    );
  });

  it.each(authPrefixes)(
    'redirects split-pane opentv:auth-required through auth mount "%s" with internal returnTo',
    (prefix) => {
      mountAuthPrefix(prefix);
      const assignSpy = vi.fn();
      vi.spyOn(window.location, 'assign').mockImplementation(assignSpy);
      const internalReturnTo = '/chats/chat-42?tab=tv#shot-3';
      window.history.replaceState({}, '', (prefix ? '/studio' : '') + internalReturnTo);

      const prefixedCanvasUrl = prefix
        ? `/studio${canvasUrl}`
        : canvasUrl;
      const { container, emitMessage } = mountWithMessageCapture(
        <I18nProvider>
          <TvCanvasArtifactView url={prefixedCanvasUrl} title="TV Canvas" reloadKey={0} />
        </I18nProvider>,
      );
      const iframe = container.querySelector('iframe')!;
      expect(iframe.getAttribute('src')).toContain(`${prefix ? '/studio' : ''}/opentv-app/projects/proj-1/canvas/canvas-1`);
      expect(iframe.getAttribute('src')).not.toContain('/studio/studio/');

      const fakeFrameWindow = { postMessage: vi.fn() } as unknown as Window;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: fakeFrameWindow,
      });

      emitMessage(
        new MessageEvent('message', {
          origin: window.location.origin,
          source: fakeFrameWindow,
          data: { type: 'opentv:auth-required', returnPath: '/projects/proj-1/canvas/canvas-1' },
        }),
      );
      expect(assignSpy).toHaveBeenCalledOnce();
      const login = new URL(String(assignSpy.mock.calls[0][0]), window.location.origin);
      expect(login.pathname).toBe(`${prefix}/auth/login`);
      expect(login.searchParams.get('returnTo')).toBe(internalReturnTo);
    },
  );

  it('forwards visibility to the same TV artifact frame on activation and load', () => {
    const view = (active: boolean) => (
      <I18nProvider>
        <TvCanvasArtifactView url={canvasUrl} title="Canvas" reloadKey={0} active={active} />
      </I18nProvider>
    );
    const { container } = mountWithMessageCapture(view(false));
    const frame = container.querySelector('iframe')!;
    const postMessage = vi.fn();
    Object.defineProperty(frame, 'contentWindow', { configurable: true, value: { postMessage } });
    frame.dispatchEvent(new Event('load'));
    for (const visible of [false, true, false]) {
      act(() => activeRoot?.render(view(visible)));
      expect(container.querySelector('iframe')).toBe(frame);
      expect(postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'opentv:host-sync', visible }), window.location.origin,
      );
    }
  });

  it('syncs effectiveWriteAccess on iframe load for matching workspace and omits it for foreign workspaceId', () => {
    mockedAccount = {
      activeWorkspace: {
        id: 'ws-1',
        externalWorkspaceId: 'ws-ext-1',
        effectiveWriteAccess: 'read_only',
      },
    };
    const { container } = mountWithMessageCapture(
      <I18nProvider>
        <TvCanvasArtifactView url={canvasUrl} title="Read-Only Canvas" reloadKey={0} />
      </I18nProvider>,
    );
    const iframe = container.querySelector('iframe')!;
    const postMessageSpy = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy } as unknown as Window,
    });

    act(() => {
      iframe.dispatchEvent(new Event('load'));
    });
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'opentv:host-sync',
        workspaceId: 'ws-ext-1',
        effectiveWriteAccess: 'read_only',
      }),
      window.location.origin,
    );

    // Foreign workspaceId prop must not inherit activeWorkspace write-access flag.
    act(() => {
      activeRoot?.render(
        <I18nProvider>
          <TvCanvasArtifactView
            url={canvasUrl}
            title="Foreign Workspace Canvas"
            reloadKey={0}
            workspaceId="ws-foreign-9"
          />
        </I18nProvider>,
      );
    });
    const lastSync = postMessageSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(lastSync.type).toBe('opentv:host-sync');
    expect(lastSync.workspaceId).toBe('ws-foreign-9');
    expect(lastSync.effectiveWriteAccess).toBeUndefined();

    // URL workspaceId query parameter (production ArtifactBrowserPane path without workspaceId prop)
    // must keep the URL workspaceId and omit activeWorkspace write-access when foreign,
    // and rebind load listener when the iframe remounts on URL change.
    const foreignUrl = '/opentv-app/projects/proj-1/canvas/canvas-2?cloud=1&embed=studio&workspaceId=ws-url-foreign';
    act(() => {
      activeRoot?.render(
        <I18nProvider>
          <TvCanvasArtifactView url={foreignUrl} title="URL Foreign Workspace Canvas" reloadKey={0} />
        </I18nProvider>,
      );
    });
    const remountedForeignFrame = container.querySelector('iframe')!;
    expect(remountedForeignFrame).not.toBe(iframe);
    const foreignPostSpy = vi.fn();
    Object.defineProperty(remountedForeignFrame, 'contentWindow', {
      configurable: true,
      value: { postMessage: foreignPostSpy } as unknown as Window,
    });
    act(() => {
      remountedForeignFrame.dispatchEvent(new Event('load'));
    });
    expect(foreignPostSpy).toHaveBeenCalledTimes(1);
    const foreignUrlSync = foreignPostSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(foreignUrlSync.type).toBe('opentv:host-sync');
    expect(foreignUrlSync.workspaceId).toBe('ws-url-foreign');
    expect(foreignUrlSync.effectiveWriteAccess).toBeUndefined();

    // Switching URL in place between two canvases in the active workspace must still rebind load sync.
    const activeWorkspaceUrlA = '/opentv-app/projects/proj-1/canvas/canvas-a?cloud=1&embed=studio&workspaceId=ws-ext-1';
    const activeWorkspaceUrlB = '/opentv-app/projects/proj-1/canvas/canvas-b?cloud=1&embed=studio&workspaceId=ws-ext-1';
    act(() => {
      activeRoot?.render(
        <I18nProvider>
          <TvCanvasArtifactView url={activeWorkspaceUrlA} title="Active Canvas A" reloadKey={0} />
        </I18nProvider>,
      );
    });
    const frameA = container.querySelector('iframe')!;
    act(() => {
      activeRoot?.render(
        <I18nProvider>
          <TvCanvasArtifactView url={activeWorkspaceUrlB} title="Active Canvas B" reloadKey={0} />
        </I18nProvider>,
      );
    });
    const frameB = container.querySelector('iframe')!;
    expect(frameB).not.toBe(frameA);
    const frameBPostSpy = vi.fn();
    Object.defineProperty(frameB, 'contentWindow', {
      configurable: true,
      value: { postMessage: frameBPostSpy } as unknown as Window,
    });
    act(() => {
      frameB.dispatchEvent(new Event('load'));
    });
    expect(frameBPostSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'opentv:host-sync',
        workspaceId: 'ws-ext-1',
        effectiveWriteAccess: 'read_only',
      }),
      window.location.origin,
    );
  });

  it('mounts TV interactive story URLs and sends in-place opentv:refresh-interactive on revision updates without remounting the iframe', () => {
    const v1Url = '/opentv-app/projects/proj-ig/interactive/c-1?cloud=1&embed=studio&story=story-1&rev=rev-1';
    const v2Url = '/opentv-app/projects/proj-ig/interactive/c-1?cloud=1&embed=studio&story=story-1&rev=rev-2';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <I18nProvider>
          <TvCanvasArtifactView
            url={v1Url}
            title="Midnight Elevator"
            reloadKey={0}
            artifact={{
              id: 'tv-interactive:proj-ig:story-1',
              kind: 'web',
              title: 'Midnight Elevator',
              url: v1Url,
              revision: 'rev-1',
              createdAt: 1,
              updatedAt: 1,
            }}
          />
        </I18nProvider>,
      );
    });

    const iframeBefore = container.querySelector('iframe')!;
    expect(iframeBefore.getAttribute('src')).toContain('/opentv-app/projects/proj-ig/interactive/c-1?');
    expect(iframeBefore.getAttribute('src')).toContain('story=story-1');
    expect(iframeBefore.getAttribute('src')).toContain('pane=1');
    expect(iframeBefore.getAttribute('src')).not.toContain('rev=');

    const postMessageSpy = vi.fn();
    Object.defineProperty(iframeBefore, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy } as unknown as Window,
    });
    act(() => {
      iframeBefore.dispatchEvent(new Event('load'));
    });

    act(() => {
      root.render(
        <I18nProvider>
          <TvCanvasArtifactView
            url={v2Url}
            title="Midnight Elevator"
            reloadKey={0}
            artifact={{
              id: 'tv-interactive:proj-ig:story-1',
              kind: 'web',
              title: 'Midnight Elevator',
              url: v2Url,
              revision: 'rev-2',
              createdAt: 1,
              updatedAt: 2,
            }}
          />
        </I18nProvider>,
      );
    });

    const iframeAfter = container.querySelector('iframe')!;
    expect(iframeAfter).toBe(iframeBefore);
    expect(postMessageSpy).toHaveBeenCalledWith(
      {
        type: 'opentv:refresh-interactive',
        projectId: 'proj-ig',
        storyId: 'story-1',
        revision: 'rev-2',
      },
      window.location.origin,
    );

    act(() => root.unmount());
    container.remove();
  });

  it.each(authPrefixes)(
    'redirects TvStudioPage opentv:auth-required through auth mount "%s" only when active',
    (prefix) => {
      mountAuthPrefix(prefix);
      const assignSpy = vi.fn();
      vi.spyOn(window.location, 'assign').mockImplementation(assignSpy);

      const { container, emitMessage } = mountWithMessageCapture(
        <I18nProvider>
          <TvStudioPage active={true} subPath="/projects/proj-1/canvas/canvas-1" />
        </I18nProvider>,
      );
      const iframe = container.querySelector('iframe')!;
      const fakeFrameWindow = { postMessage: vi.fn() } as unknown as Window;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: fakeFrameWindow,
      });

      emitMessage(
        new MessageEvent('message', {
          origin: window.location.origin,
          source: fakeFrameWindow,
          data: { type: 'opentv:auth-required', returnPath: '/projects/proj-1/canvas/canvas-1' },
        }),
      );
      expect(assignSpy).toHaveBeenCalledOnce();
      const login = new URL(String(assignSpy.mock.calls[0][0]), window.location.origin);
      expect(login.pathname).toBe(`${prefix}/auth/login`);
      expect(login.searchParams.get('returnTo')).toBe('/studios/tv/projects/proj-1/canvas/canvas-1');
    },
  );
});
