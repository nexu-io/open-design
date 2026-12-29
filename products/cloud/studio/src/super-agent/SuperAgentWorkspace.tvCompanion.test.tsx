// @vitest-environment happy-dom
import { act, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../shared/public-base';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { I18nProvider } from '../i18n/I18n';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { fetchTvProjectOverview, fetchTvReferenceProjects } from './useComposerResources';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { preloadArtifactBrowserPane, SuperAgentWorkspace } from './SuperAgentWorkspace';
import { clearSuperAgentCache } from './superAgentClient';

function mountTvCompanionTest(fetchHandler: (url: URL, init?: RequestInit) => Promise<Response> | Response) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  setCloudAuthHint('authenticated');
  setPrivateSwrIdentity({ userId: 'tv-user', workspaceId: 'ws-1' });
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    settings.enableIframePageLoading = loadFrames;
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    setCloudFeatureOverridesForTest(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
    vi.unstubAllGlobals();
  });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.href);
    if (url.pathname.endsWith('/account/summary')) {
      return Response.json({
        authenticated: true,
        user: { id: 'tv-user', email: 'tv@example.test' },
        activeWorkspace: { id: 'ws-1', externalWorkspaceId: 'ws-1' },
      });
    }
    return await fetchHandler(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { container, root, fetchMock };
}

describe('SuperAgentWorkspace TV canvas companion', () => {
  it('blocks TV companion and composer requests in unconfigured cloud shells', async () => {
    const { root, container, fetchMock } = mountTvCompanionTest(() => Response.json({ conversations: [] }));
    setCloudFeatureOverridesForTest(null);
    const noop = vi.fn();
    await act(async () => {
      root.render(<I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={null} requestedMode="tv" requestedTvCanvas={{ projectId: 'p', canvasId: 'c' }}
          onChatIdChange={noop} onOpenDesignProject={noop} onOpenMotionProject={noop} onOpenAsset={noop}
          onOpenBrandKit={noop} onOpenAgentSettings={noop} onOpenMcp={noop} />
      </I18nProvider>);
    });
    expect(await fetchTvReferenceProjects('ws-1')).toEqual([]);
    expect(await fetchTvProjectOverview('p', 'ws-1')).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/opentv/'))).toEqual([]);
    expect(container.querySelector('iframe[src*="opentv-app"]')).toBeNull();
    expect(noop).not.toHaveBeenCalled();
  });

  it('opens an empty left SuperAgent chat and right TV canvas editor when requestedTvCanvas is set', async () => {
    const createBodies: Array<Record<string, unknown>> = [];
    const seenHeaders: Array<string | null> = [];
    const onChatIdChange = vi.fn();
    let createdConversation: Record<string, unknown> | null = null;
    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-1') {
        const headers = new Headers(init?.headers);
        seenHeaders.push(headers.get(OPENTV_WORKSPACE_HEADER));
        return Response.json({ project: { id: 'tv-proj-1', name: 'Neon Rain Short Drama', activeCanvasId: 'tv-canvas-1' } });
      }
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        createBodies.push(body);
        const now = Date.now();
        createdConversation = {
          id: 'sa-tv-chat-1',
          title: body.title ?? 'Short Drama Studio',
          intent: body.intent ?? 'tv',
          state: 'idle',
          messages: [],
          approvals: [],
          artifacts: body.initialArtifact ? [body.initialArtifact] : [],
          activeArtifactId: (body.initialArtifact as { id?: string } | undefined)?.id,
          createdAt: now,
          updatedAt: now,
        };
        return Response.json({ conversation: createdConversation });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-tv-chat-1')) {
        return Response.json({ conversation: createdConversation });
      }
      return Response.json({});
    });

    function Harness() {
      const [chatId, setChatId] = useState<string | null>(null);
      return (
        <SuperAgentWorkspace
          active
          chatId={chatId}
          requestedMode={chatId ? null : 'tv'}
          requestedTvCanvas={chatId ? null : { projectId: 'tv-proj-1', canvasId: 'tv-canvas-1', workspaceId: 'ws-1' }}
          onChatIdChange={(nextId, replace) => {
            onChatIdChange(nextId, replace);
            setChatId(nextId);
          }}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      );
    }

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => expect(onChatIdChange).toHaveBeenCalledWith('sa-tv-chat-1', true));
    expect(seenHeaders).toContain('ws-1');
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]).toMatchObject({
      intent: 'tv',
      title: 'Neon Rain Short Drama',
      requestId: 'open-tv:tv-proj-1:tv-canvas-1',
      interactionTrack: 'direct',
      supportsChoiceCard: false,
    });
    const initialArtifact = createBodies[0]?.initialArtifact as { id?: string; kind?: string; url?: string };
    expect(initialArtifact?.id).toBe('tv:tv-proj-1:tv-canvas-1');
    expect(initialArtifact?.kind).toBe('web');
    expect(initialArtifact?.url).toContain('/opentv-app/projects/tv-proj-1/canvas/tv-canvas-1');

    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-1/canvas/tv-canvas-1');
      expect(document.querySelector('.om-sa-viewer-toolbar')).toBeNull();
      expect(iframe?.src).toContain('pane=1');
    });

    // Must render Design-aligned companion empty state (not the creation home landing hero).
    await vi.waitFor(() => {
      const empty = container.querySelector('.om-sa-viewer-empty');
      expect(empty?.textContent).toContain('Neon Rain Short Drama');
      expect(empty?.textContent).toContain('Describe what you want Super Agent to change');
    });
    expect(container.querySelector('.om-sa-home')).toBeNull();
  });

  it('reuses an existing SuperAgent conversation bound to the TV project instead of creating duplicates', async () => {
    const createBodies: Array<Record<string, unknown>> = [];
    const onChatIdChange = vi.fn();
    const { root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        if (url.searchParams.get('gameId') === 'tv-proj-2') {
          return Response.json({
            conversations: [{ id: 'sa-existing-tv-2', title: 'Existing TV Drama', intent: 'tv', state: 'idle' }],
            externalTasks: [],
          });
        }
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats') && init?.method === 'POST') {
        createBodies.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        return Response.json({});
      }
      return Response.json({});
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="tv"
            requestedTvCanvas={{ projectId: 'tv-proj-2', canvasId: 'tv-canvas-2' }}
            onChatIdChange={onChatIdChange}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => expect(onChatIdChange).toHaveBeenCalledWith('sa-existing-tv-2', true));
    expect(createBodies).toHaveLength(0);
  });

  it('reopens the server-persisted activeCanvasId when revisiting a linked TV project without canvasId (OPEND-8409)', async () => {
    const onChatIdChange = vi.fn();
    const now = Date.now();
    const linkedConversation = {
      id: 'sa-existing-tv-revisit',
      title: 'Multi-Canvas Drama',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      // Stale initial artifact from before the user switched to Canvas 2 inside the iframe
      activeArtifactId: 'tv:tv-proj-revisit:tv-canvas-1',
      artifacts: [
        {
          id: 'tv:tv-proj-revisit:tv-canvas-1',
          kind: 'web',
          title: 'Multi-Canvas Drama',
          url: '/opentv-app/projects/tv-proj-revisit/canvas/tv-canvas-1',
          updatedAt: now,
        },
      ],
    };

    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-revisit') {
        return Response.json({
          project: { id: 'tv-proj-revisit', name: 'Multi-Canvas Drama', activeCanvasId: 'tv-canvas-2' },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        if (url.searchParams.get('gameId') === 'tv-proj-revisit') {
          return Response.json({
            conversations: [{ id: 'sa-existing-tv-revisit', title: 'Multi-Canvas Drama', intent: 'tv', state: 'idle' }],
            externalTasks: [],
          });
        }
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-existing-tv-revisit')) {
        return Response.json({ conversation: linkedConversation });
      }
      return Response.json({});
    });

    function Harness() {
      const [chatId, setChatId] = useState<string | null>(null);
      return (
        <SuperAgentWorkspace
          active
          chatId={chatId}
          requestedMode={chatId ? null : 'tv'}
          requestedTvCanvas={chatId ? null : { projectId: 'tv-proj-revisit', workspaceId: 'ws-1' }}
          onChatIdChange={(nextId, replace) => {
            onChatIdChange(nextId, replace);
            setChatId(nextId);
          }}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      );
    }

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => expect(onChatIdChange).toHaveBeenCalledWith('sa-existing-tv-revisit', true));
    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-revisit/canvas/tv-canvas-2');
      expect(iframe?.src).not.toContain('tv-canvas-1');
    });
  });

  it.each([false, true])('restores the persisted TV canvas on /agent/:chatId only when enabled (OPEND-8409, enabled: %s)', async enabled => {
    const now = Date.now();
    const savedConversation = {
      id: 'sa-reload-tv-1',
      title: 'Reload Multi-Canvas Drama',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      activeArtifactId: 'tv:tv-proj-reload:tv-canvas-1',
      artifacts: [
        {
          id: 'tv:tv-proj-reload:tv-canvas-1',
          kind: 'web',
          title: 'Reload Multi-Canvas Drama',
          url: '/opentv-app/projects/tv-proj-reload/canvas/tv-canvas-1?cloud=1&embed=studio&workspaceId=ws-1',
          updatedAt: now,
        },
      ],
    };

    const { container, root, fetchMock } = mountTvCompanionTest(async (url) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-reload') {
        return Response.json({
          project: { id: 'tv-proj-reload', name: 'Reload Multi-Canvas Drama', activeCanvasId: 'tv-canvas-2' },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-reload-tv-1')) {
        return Response.json({ conversation: savedConversation });
      }
      if (url.pathname.endsWith('/super-agent/chats')) {
        return Response.json({ conversations: [{ ...savedConversation, artifactCount: 1 }], externalTasks: [] });
      }
      return Response.json({});
    });
    setCloudFeatureOverridesForTest({ opentvCloud: enabled });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId="sa-reload-tv-1"
            requestedMode={null}
            requestedTvCanvas={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    if (!enabled) {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/chats/sa-reload-tv-1'))).toBe(true);
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/opentv/'))).toBe(false);
      expect(container.querySelector('iframe[src*="opentv-app"]')).toBeNull();
      return;
    }
    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-reload/canvas/tv-canvas-2');
      expect(iframe?.src).not.toContain('tv-canvas-1');
    });
  });

  it('survives StrictMode remount and concurrent chat refresh while resolving activeCanvasId on direct reload (OPEND-8409)', async () => {
    const now = Date.now();
    const makeConversation = (updatedAt: number) => ({
      id: 'sa-reload-race-1',
      title: 'Race Multi-Canvas Drama',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt,
      messages: [],
      approvals: [],
      activeArtifactId: 'tv:tv-proj-race:tv-canvas-1',
      artifacts: [
        {
          id: 'tv:tv-proj-race:tv-canvas-1',
          kind: 'web',
          title: 'Race Multi-Canvas Drama',
          // Intentionally omit workspaceId in stored URL to verify fallback to activeWorkspace header
          url: '/opentv-app/projects/tv-proj-race/canvas/tv-canvas-1?cloud=1&embed=studio',
          updatedAt,
        },
      ],
    });

    let releaseOverview!: () => void;
    const overviewGate = new Promise<void>(resolve => {
      releaseOverview = resolve;
    });
    let chatGetCount = 0;

    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-race') {
        const wsHeader = new Headers(init?.headers).get(OPENTV_WORKSPACE_HEADER);
        if (wsHeader !== 'ws-1') {
          return new Response(JSON.stringify({ error: 'not found in personal workspace' }), { status: 404 });
        }
        await overviewGate;
        return Response.json({
          project: { id: 'tv-proj-race', name: 'Race Multi-Canvas Drama', activeCanvasId: 'tv-canvas-2' },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-reload-race-1')) {
        chatGetCount += 1;
        return Response.json({ conversation: makeConversation(now + chatGetCount * 1000) });
      }
      if (url.pathname.endsWith('/super-agent/chats')) {
        return Response.json({ conversations: [{ ...makeConversation(now), artifactCount: 1 }], externalTasks: [] });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <StrictMode>
          <I18nProvider initialLocale="en">
            <SuperAgentWorkspace
              active
              chatId="sa-reload-race-1"
              requestedMode={null}
              requestedTvCanvas={null}
              onChatIdChange={vi.fn()}
              onOpenDesignProject={vi.fn()}
              onOpenMotionProject={vi.fn()}
              onOpenAsset={vi.fn()}
              onOpenBrandKit={vi.fn()}
              onOpenAgentSettings={vi.fn()}
              onOpenMcp={vi.fn()}
            />
          </I18nProvider>
        </StrictMode>,
      );
    });

    // Wait for initial render + StrictMode effect churn while overview fetch is still pending, then resolve overview.
    await vi.waitFor(() => {
      expect(container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe')).not.toBeNull();
    });
    await act(async () => {
      releaseOverview();
    });

    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-race/canvas/tv-canvas-2');
      expect(iframe?.src).not.toContain('tv-canvas-1');
    });
  });

  it('clears the TV companion loading state when chat creation fails so fallback preview stays usable', async () => {
    const onChatIdChange = vi.fn();
    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-err') {
        return Response.json({ project: { id: 'tv-proj-err', name: 'Offline TV Project', activeCanvasId: 'tv-canvas-err' } });
      }
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats') && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: 'temporary failure' }), { status: 500 });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="tv"
            requestedTvCanvas={{ projectId: 'tv-proj-err', canvasId: 'tv-canvas-err' }}
            onChatIdChange={onChatIdChange}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => {
      expect(container.querySelector('.om-sa-loading')).toBeNull();
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-err/canvas/tv-canvas-err');
    });
    expect(onChatIdChange).not.toHaveBeenCalled();
  });

  it('captures pointer and marks workspace data-resizing while dragging vertical split resizer over TV iframe', async () => {
    const now = Date.now();
    const tvChat = {
      id: 'chat-tv-resize',
      title: 'Seedance 2.6 · 深海巨蛇',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      activeArtifactId: 'tv:tv-proj-resize',
      artifacts: [
        {
          id: 'tv:tv-proj-resize',
          kind: 'tv-project',
          title: 'Seedance 2.6 · 深海巨蛇',
          projectId: 'tv-proj-resize',
          canvasId: 'tv-canvas-resize',
          embedPath: '/opentv-app/projects/tv-proj-resize/canvas/tv-canvas-resize?cloud=1&embed=studio',
          updatedAt: now,
        },
      ],
    };

    const { container, root } = mountTvCompanionTest(async (url) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-resize') {
        return Response.json({ project: { id: 'tv-proj-resize', name: 'Seedance 2.6 · 深海巨蛇', activeCanvasId: 'tv-canvas-resize' } });
      }
      if (url.pathname.endsWith('/super-agent/chats/chat-tv-resize')) {
        return Response.json({ conversation: tvChat });
      }
      if (url.pathname.endsWith('/super-agent/chats')) {
        return Response.json({ conversations: [{ ...tvChat, artifactCount: 1 }], externalTasks: [] });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId="chat-tv-resize"
            requestedMode="tv"
            requestedTvCanvas={{ projectId: 'tv-proj-resize', canvasId: 'tv-canvas-resize', workspaceId: 'ws-1' }}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => {
      expect(container.querySelector('.om-sa-resizer')).not.toBeNull();
      expect(container.querySelector('.om-sa-iframe-frame iframe')).not.toBeNull();
    });

    const workspace = container.querySelector<HTMLElement>('.om-super-agent')!;
    const resizer = container.querySelector<HTMLElement>('.om-sa-resizer')!;
    const viewerSlot = container.querySelector<HTMLElement>('.om-sa-viewer-slot')!;
    const measure = vi.fn(() => 1440);
    Object.defineProperty(workspace, 'clientWidth', { configurable: true, get: measure });
    vi.spyOn(viewerSlot, 'getBoundingClientRect').mockReturnValue({
      width: 720, height: 800, top: 0, left: 720, right: 1440, bottom: 800, x: 720, y: 0, toJSON: () => ({}),
    });

    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    resizer.setPointerCapture = setPointerCapture;
    resizer.hasPointerCapture = vi.fn(() => true);
    resizer.releasePointerCapture = releasePointerCapture;

    const PointerEvt = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;

    await act(async () => {
      resizer.dispatchEvent(new PointerEvt('pointerdown', {
        bubbles: true, button: 0, clientX: 720, pointerId: 7, isPrimary: true,
      } as PointerEventInit));
    });

    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(workspace.getAttribute('data-resizing')).toBe('vertical');

    const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(42);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    onTestFinished(() => { frame.mockRestore(); cancel.mockRestore(); });
    measure.mockClear();
    const move = (clientX: number, pointerId = 7) => resizer.dispatchEvent(new PointerEvt('pointermove', {
      bubbles: true, clientX, pointerId, isPrimary: true,
    } as PointerEventInit));
    await act(async () => { move(800); move(920); move(300, 8); });
    expect(frame).toHaveBeenCalledOnce();
    expect(viewerSlot.style.width).not.toBe('520px');
    frame.mock.calls[0][0](0);
    expect(viewerSlot.style.width).toBe('520px');
    expect(viewerSlot.style.flexBasis).toBe('520px');
    expect(resizer.getAttribute('aria-valuenow')).toBe('520');
    expect(measure).not.toHaveBeenCalled();

    // A 1440px workspace minus sidebar and divider leaves 1199px. Keep 400px for chat.
    const ratioKey = 'motion.super-agent.viewer-ratio.v1';
    onTestFinished(() => writeStorage('local', ratioKey, null));
    expect(readStorage('local', ratioKey)).toBeNull();
    await act(async () => { move(620); });
    expect(viewerSlot.style.width).toBe('520px');
    expect(readStorage('local', ratioKey)).toBeNull();
    expect(measure).not.toHaveBeenCalled();

    await act(async () => {
      resizer.dispatchEvent(new PointerEvt('pointerup', {
        bubbles: true, clientX: 620, pointerId: 7, isPrimary: true,
      } as PointerEventInit));
    });

    expect(cancel).toHaveBeenCalledWith(42);
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(Number(readStorage('local', ratioKey))).toBeCloseTo(799 / 1199);
    expect(workspace.hasAttribute('data-resizing')).toBe(false);

    // Subsequent pointer moves after release must not resize
    await act(async () => {
      window.dispatchEvent(new PointerEvt('pointermove', {
        bubbles: true, clientX: 1000, pointerId: 7, isPrimary: true,
      } as PointerEventInit));
    });
    expect(viewerSlot.style.width).toBe('799px');
  });

  it('re-syncs server-persisted activeCanvasId when switching away and returning to a TV chat in SPA mode (OPEND-8409)', async () => {
    const now = Date.now();
    let serverActiveCanvasId = 'tv-canvas-1';
    const tvChat = {
      id: 'sa-spa-tv-1',
      title: 'SPA Multi-Canvas Drama',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      activeArtifactId: 'tv:tv-proj-spa:tv-canvas-1',
      artifacts: [
        {
          id: 'tv:tv-proj-spa:tv-canvas-1',
          kind: 'web',
          title: 'SPA Multi-Canvas Drama',
          url: '/opentv-app/projects/tv-proj-spa/canvas/tv-canvas-1?cloud=1&embed=studio&workspaceId=ws-1',
          updatedAt: now,
        },
      ],
    };
    const otherChat = {
      id: 'sa-spa-other',
      title: 'Other Chat',
      intent: 'general',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      artifacts: [],
    };

    const { container, root } = mountTvCompanionTest(async (url) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-spa') {
        return Response.json({
          project: { id: 'tv-proj-spa', name: 'SPA Multi-Canvas Drama', activeCanvasId: serverActiveCanvasId },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-spa-tv-1')) {
        return Response.json({ conversation: tvChat });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-spa-other')) {
        return Response.json({ conversation: otherChat });
      }
      if (url.pathname.endsWith('/super-agent/chats')) {
        return Response.json({
          conversations: [
            { ...tvChat, artifactCount: 1 },
            { ...otherChat, artifactCount: 0 },
          ],
          externalTasks: [],
        });
      }
      return Response.json({});
    });

    const renderChat = async (activeChatId: string) => {
      await act(async () => {
        await preloadArtifactBrowserPane();
        root.render(
          <I18nProvider initialLocale="en">
            <SuperAgentWorkspace
              active
              chatId={activeChatId}
              requestedMode={null}
              requestedTvCanvas={null}
              onChatIdChange={vi.fn()}
              onOpenDesignProject={vi.fn()}
              onOpenMotionProject={vi.fn()}
              onOpenAsset={vi.fn()}
              onOpenBrandKit={vi.fn()}
              onOpenAgentSettings={vi.fn()}
              onOpenMcp={vi.fn()}
            />
          </I18nProvider>,
        );
      });
    };

    await renderChat('sa-spa-tv-1');
    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-spa/canvas/tv-canvas-1');
    });

    // User switches to Canvas 2 inside the TV iframe, then navigates to another chat and back in SPA mode
    serverActiveCanvasId = 'tv-canvas-2';
    await renderChat('sa-spa-other');
    await renderChat('sa-spa-tv-1');

    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-spa/canvas/tv-canvas-2');
    });
  });

  it('opens TV interactive stories in SuperAgent companion without requiring a canvasId and upserts onto linked chats', async () => {
    const now = Date.now();
    const createdRequests: Array<Record<string, unknown>> = [];
    const createdChat = {
      id: 'sa-tv-ig-1',
      title: 'Midnight Elevator',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      artifacts: [
        {
          id: 'tv-interactive:tv-proj-ig:story-1',
          kind: 'web',
          title: 'Midnight Elevator',
          subtitle: 'TV Interactive Story',
          projectId: 'tv-proj-ig',
          url: '/opentv-app/projects/tv-proj-ig/interactive?cloud=1&embed=studio&story=story-1&mode=play&workspaceId=ws-1',
          createdAt: now,
          updatedAt: now,
          presentedAt: now,
        },
      ],
    };

    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-ig') {
        return Response.json({
          project: { id: 'tv-proj-ig', name: 'Midnight Elevator' },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        createdRequests.push(body);
        return Response.json({ conversation: createdChat }, { status: 201 });
      }
      if (url.pathname.endsWith('/super-agent/chats')) {
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-tv-ig-1')) {
        return Response.json({ conversation: createdChat });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="tv"
            requestedTvCanvas={{
              kind: 'interactive',
              projectId: 'tv-proj-ig',
              storyId: 'story-1',
              mode: 'play',
              workspaceId: 'ws-1',
            }}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-ig/interactive?');
      expect(iframe?.src).toContain('story=story-1');
      expect(iframe?.src).toContain('mode=play');
      expect(iframe?.src).toContain('pane=1');
    });
    // Interactive studio artifact hides the generic web address bar
    expect(container.querySelector('.om-sa-address-form')).toBeNull();
    expect(createdRequests.length).toBe(1);
    expect((createdRequests[0].initialArtifact as { id?: string })?.id).toBe('tv-interactive:tv-proj-ig:story-1');
  });

  it('clears the interactive TV companion loading state when chat creation fails so fallback preview stays usable', async () => {
    const onChatIdChange = vi.fn();
    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-ig-err') {
        return Response.json({ project: { id: 'tv-proj-ig-err', name: 'Offline Interactive Story' } });
      }
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats') && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: 'temporary failure' }), { status: 500 });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="tv"
            requestedTvCanvas={{
              kind: 'interactive',
              projectId: 'tv-proj-ig-err',
              storyId: 'story-err',
              mode: 'play',
              workspaceId: 'ws-1',
            }}
            onChatIdChange={onChatIdChange}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => {
      expect(container.querySelector('.om-sa-loading')).toBeNull();
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-ig-err/interactive?');
      expect(iframe?.src).toContain('story=story-err');
      expect(iframe?.src).toContain('mode=play');
    });
    expect(onChatIdChange).not.toHaveBeenCalled();
  });

  it('preserves an explicit secondary canvasId when creating a new TV companion chat even when server activeCanvasId differs', async () => {
    const onChatIdChange = vi.fn();
    let overviewCalls = 0;
    let createdConversation: Record<string, unknown> | null = null;
    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-c2') {
        overviewCalls += 1;
        return Response.json({
          project: { id: 'tv-proj-c2', name: 'Secondary Canvas Drama', activeCanvasId: 'tv-canvas-1' },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        const now = Date.now();
        createdConversation = {
          id: 'sa-tv-chat-c2',
          title: body.title ?? 'Short Drama Studio',
          intent: body.intent ?? 'tv',
          state: 'idle',
          messages: [],
          approvals: [],
          artifacts: body.initialArtifact ? [body.initialArtifact] : [],
          activeArtifactId: (body.initialArtifact as { id?: string } | undefined)?.id,
          createdAt: now,
          updatedAt: now,
        };
        return Response.json({ conversation: createdConversation });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-tv-chat-c2')) {
        return Response.json({ conversation: createdConversation });
      }
      return Response.json({});
    });

    function Harness() {
      const [chatId, setChatId] = useState<string | null>(null);
      return (
        <SuperAgentWorkspace
          active
          chatId={chatId}
          requestedMode={chatId ? null : 'tv'}
          requestedTvCanvas={chatId ? null : { projectId: 'tv-proj-c2', canvasId: 'tv-canvas-2', workspaceId: 'ws-1' }}
          onChatIdChange={(nextId, replace) => {
            onChatIdChange(nextId, replace);
            setChatId(nextId);
          }}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      );
    }

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => expect(onChatIdChange).toHaveBeenCalledWith('sa-tv-chat-c2', true));
    // Flush any post-render overview sync effects that might attempt to overwrite the explicit canvas.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
    expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-c2/canvas/tv-canvas-2');
    expect(iframe?.src).not.toContain('tv-canvas-1');
    expect(overviewCalls).toBe(1);
  });

  it('does not redundantly re-fetch project overview after opening a linked TV companion chat with workspaceId', async () => {
    const onChatIdChange = vi.fn();
    let overviewCalls = 0;
    const now = Date.now();
    const linkedConversation = {
      id: 'sa-linked-ws-1',
      title: 'Workspace Synced Drama',
      intent: 'tv',
      engine: 'pilot',
      model: 'gemini-3.8-flash',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      messages: [],
      approvals: [],
      activeArtifactId: 'tv:tv-proj-ws-sync:tv-canvas-1',
      artifacts: [
        {
          id: 'tv:tv-proj-ws-sync:tv-canvas-1',
          kind: 'web',
          title: 'Workspace Synced Drama',
          url: '/opentv-app/projects/tv-proj-ws-sync/canvas/tv-canvas-1?cloud=1&embed=studio&workspaceId=ws-1',
          updatedAt: now,
        },
      ],
    };

    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-ws-sync') {
        overviewCalls += 1;
        return Response.json({
          project: { id: 'tv-proj-ws-sync', name: 'Workspace Synced Drama', activeCanvasId: 'tv-canvas-2' },
        });
      }
      if (url.pathname.endsWith('/super-agent/chats') && (!init?.method || init.method === 'GET')) {
        if (url.searchParams.get('gameId') === 'tv-proj-ws-sync') {
          return Response.json({
            conversations: [{ id: 'sa-linked-ws-1', title: 'Workspace Synced Drama', intent: 'tv', state: 'idle' }],
            externalTasks: [],
          });
        }
        return Response.json({ conversations: [], externalTasks: [] });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-linked-ws-1')) {
        return Response.json({ conversation: linkedConversation });
      }
      return Response.json({});
    });

    function Harness() {
      const [chatId, setChatId] = useState<string | null>(null);
      return (
        <SuperAgentWorkspace
          active
          chatId={chatId}
          requestedMode={chatId ? null : 'tv'}
          requestedTvCanvas={chatId ? null : { projectId: 'tv-proj-ws-sync', workspaceId: 'ws-1' }}
          onChatIdChange={(nextId, replace) => {
            onChatIdChange(nextId, replace);
            setChatId(nextId);
          }}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      );
    }

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => expect(onChatIdChange).toHaveBeenCalledWith('sa-linked-ws-1', true));
    await vi.waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-iframe-frame iframe');
      expect(iframe?.src).toContain('/opentv-app/projects/tv-proj-ws-sync/canvas/tv-canvas-2');
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    expect(overviewCalls).toBe(1);
  });

  it('opens stitched TV MP4 UUID chips from assistant Markdown in the video lightbox instead of file:// FILE_NOT_FOUND', async () => {
    const now = Date.now();
    const stitchedMp4 = 'fed0f7b2-d02b-421a-8ce3-4907f99498e6.mp4';
    const missingMp4 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.mp4';
    const signHeaders: Array<string | null> = [];
    const fileContentPaths: string[] = [];

    const conversation = {
      id: 'sa-tv-stitched-1',
      title: '力士脱靴·李白（2集竖屏短剧）',
      intent: 'tv',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      approvals: [],
      activeArtifactId: 'tv:tv-proj-libai:canvas-main',
      artifacts: [
        {
          id: 'tv:tv-proj-libai:canvas-main',
          kind: 'web',
          title: '力士脱靴·李白（2集竖屏短剧）',
          url: '/opentv-app/projects/tv-proj-libai/canvas/canvas-main?cloud=1&embed=studio&workspaceId=ws-drama-1',
          createdAt: now,
          updatedAt: now,
        },
      ],
      messages: [
        {
          id: 'm-user-1',
          role: 'user',
          text: '最终成片呢？',
          createdAt: now,
        },
        {
          id: 'm-assistant-1',
          role: 'assistant',
          text: `已生成成片：\`${stitchedMp4}\` 和本地兜底文件 \`${missingMp4}\``,
          createdAt: now + 1,
        },
      ],
    };

    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname === '/api/opentv/projects/tv-proj-libai') {
        return Response.json({
          project: { id: 'tv-proj-libai', name: '力士脱靴·李白', activeCanvasId: 'canvas-main' },
        });
      }
      if (url.pathname === '/api/opentv/assets/sign' && init?.method === 'POST') {
        signHeaders.push(new Headers(init.headers).get(OPENTV_WORKSPACE_HEADER));
        const body = JSON.parse(String(init.body ?? '{}')) as { projectId?: string; assetIds?: string[] };
        if (body.projectId === 'tv-proj-libai' && body.assetIds?.includes(stitchedMp4)) {
          return Response.json({
            urls: {
              [stitchedMp4]: { url: 'https://s3.example.test/libai-ep2-inline.mp4?X-Amz-Signature=abc' },
            },
          });
        }
        return new Response(null, { status: 404 });
      }
      if (url.pathname === '/api/opentv/projects/tv-proj-libai/assets/download-url') {
        if (url.searchParams.get('path') === stitchedMp4) {
          return Response.json({
            url: 'https://s3.example.test/libai-ep2-dl.mp4?X-Amz-Signature=def',
            filename: stitchedMp4,
            attachmentReady: true,
          });
        }
        return new Response(null, { status: 404 });
      }
      if (url.pathname.endsWith('/super-agent/file-content')) {
        fileContentPaths.push(url.searchParams.get('path') ?? '');
        return Response.json({ error: 'FILE_NOT_FOUND' }, { status: 404 });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-tv-stitched-1')) {
        return Response.json({ conversation });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId="sa-tv-stitched-1"
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const stitchedChip = await vi.waitFor(() => {
      const link = Array.from(container.querySelectorAll<HTMLAnchorElement>('a.om-sa-file-chip'))
        .find(el => el.textContent?.includes(stitchedMp4));
      expect(link).toBeTruthy();
      return link!;
    });

    expect(stitchedChip.getAttribute('href')).toBe(`/api/opentv/assets/tv-proj-libai/${stitchedMp4}/file`);

    await act(async () => {
      stitchedChip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    await vi.waitFor(() => {
      const video = document.querySelector<HTMLVideoElement>('video.om-sa-lightbox-video');
      expect(video?.getAttribute('src')).toBe('https://s3.example.test/libai-ep2-inline.mp4?X-Amz-Signature=abc');
    });
    expect(signHeaders).toEqual(['ws-drama-1']);
    expect(fileContentPaths).toEqual([]);
    expect(container.textContent).not.toContain('FILE_NOT_FOUND');

    // Clicking a UUID MP4 that does NOT exist in the TV project falls back cleanly to workspace-file lookup.
    const missingChip = Array.from(container.querySelectorAll<HTMLAnchorElement>('a.om-sa-file-chip'))
      .find(el => el.textContent?.includes(missingMp4));
    expect(missingChip).toBeTruthy();

    await act(async () => {
      missingChip!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    await vi.waitFor(() => {
      expect(fileContentPaths).toContain(missingMp4);
    });
  });

  it('opens persisted opendesign_present TV asset-video cards via signed team-workspace URLs under merged site (/studio/_api/site) and preserves them in Viewer', async () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', PUBLIC_BASE_META_NAME);
    meta.setAttribute('content', '/studio');
    meta.setAttribute('data-origin', 'https://open-design.ai');
    meta.setAttribute('data-api', '/studio/_api/site');
    meta.setAttribute('data-auth', '/studio/_api/game');
    meta.setAttribute('data-assets', '/studio-assets/game/build-1');
    document.head.appendChild(meta);
    resetPublicBaseCache();
    onTestFinished(() => {
      document.querySelector(`meta[name="${PUBLIC_BASE_META_NAME}"]`)?.remove();
      resetPublicBaseCache();
    });

    const now = Date.now();
    const stitchedMp4 = 'fed0f7b2-d02b-421a-8ce3-4907f99498e6.mp4';
    const artifactId = `tv-asset:tv-proj-present:${stitchedMp4}`;
    const signCalls: Array<{ path: string; wsHeader: string | null }> = [];
    const downloadUrlCalls: Array<{ path: string; wsHeader: string | null }> = [];

    const conversation = {
      id: 'sa-tv-present-1',
      title: 'Present TV Video',
      intent: 'tv',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      approvals: [],
      activeArtifactId: 'tv:tv-proj-present:canvas-main',
      artifacts: [
        {
          id: 'tv:tv-proj-present:canvas-main',
          kind: 'web',
          title: 'Present TV Video',
          url: '/opentv-app/projects/tv-proj-present/canvas/canvas-main?cloud=1&embed=studio&workspaceId=ws-team-tv',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: artifactId,
          kind: 'asset-video',
          title: 'EP2 Final Cut',
          projectId: 'tv-proj-present',
          url: `/api/opentv/assets/tv-proj-present/${stitchedMp4}/file`,
          downloadUrl: `/api/opentv/assets/tv-proj-present/${stitchedMp4}/file?download=1&filename=ep2.mp4`,
          createdAt: now + 1,
          updatedAt: now + 1,
          presentedAt: now + 1,
        },
      ],
      messages: [
        {
          id: 'm-user-present',
          role: 'user',
          text: '把成片给我看下',
          createdAt: now,
        },
        {
          id: 'm-assistant-present',
          role: 'assistant',
          text: `成片已准备好：[直接链接](/studio/_api/site/api/opentv/assets/tv-proj-present/${stitchedMp4}/file)`,
          artifactIds: [artifactId],
          createdAt: now + 1,
        },
      ],
    };

    const { container, root } = mountTvCompanionTest(async (url, init) => {
      if (url.pathname.endsWith('/api/opentv/projects/tv-proj-present')) {
        return Response.json({
          project: { id: 'tv-proj-present', name: 'Present TV Video', activeCanvasId: 'canvas-main' },
        });
      }
      if (url.pathname.endsWith('/api/opentv/assets/sign') && init?.method === 'POST') {
        signCalls.push({ path: url.pathname, wsHeader: new Headers(init.headers).get(OPENTV_WORKSPACE_HEADER) });
        return Response.json({
          urls: {
            [stitchedMp4]: { url: 'https://s3.example.test/present-ep2-inline.mp4?sig=inline1' },
          },
        });
      }
      if (url.pathname.endsWith('/api/opentv/projects/tv-proj-present/assets/download-url')) {
        downloadUrlCalls.push({ path: url.pathname, wsHeader: new Headers(init?.headers).get(OPENTV_WORKSPACE_HEADER) });
        return Response.json({
          url: 'https://s3.example.test/present-ep2-dl.mp4?sig=dl2',
          filename: 'ep2.mp4',
        });
      }
      if (url.pathname.endsWith('/super-agent/chats/sa-tv-present-1')) {
        return Response.json({ conversation });
      }
      return Response.json({});
    });

    await act(async () => {
      await preloadArtifactBrowserPane();
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId="sa-tv-present-1"
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Deliverable card renders for the persisted opendesign_present TV asset-video
    const playButton = await vi.waitFor(() => {
      const card = container.querySelector<HTMLElement>('.om-sa-deliverable-card[data-kind="asset-video"]');
      expect(card).toBeTruthy();
      const stageVideo = card!.querySelector<HTMLVideoElement>('video.om-sa-deliverable-stage-img');
      if (stageVideo) {
        expect(stageVideo.getAttribute('src')).toBe(`/studio/_api/site/api/opentv/assets/tv-proj-present/${stitchedMp4}/file`);
      }
      const btn = card!.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]');
      expect(btn).toBeTruthy();
      return btn!;
    });

    // Clicking Play on the TV deliverable card resolves signed S3 URLs with team workspace header
    await act(async () => {
      playButton.click();
    });

    await vi.waitFor(() => {
      const video = document.querySelector<HTMLVideoElement>('video.om-sa-lightbox-video');
      expect(video?.getAttribute('src')).toBe('https://s3.example.test/present-ep2-inline.mp4?sig=inline1');
    });
    expect(signCalls).toEqual([
      { path: '/studio/_api/site/api/opentv/assets/sign', wsHeader: 'ws-team-tv' },
    ]);
    expect(downloadUrlCalls).toEqual([
      { path: '/studio/_api/site/api/opentv/projects/tv-proj-present/assets/download-url', wsHeader: 'ws-team-tv' },
    ]);

    // Escalating from Lightbox -> Open in Viewer opens the persisted tab with the refreshed signed URLs
    const openInViewerBtn = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-lightbox-actions button')]
      .find(btn => btn.textContent?.includes('Open in Viewer'));
    expect(openInViewerBtn).toBeTruthy();
    await act(async () => {
      openInViewerBtn!.click();
    });

    await vi.waitFor(() => {
      const viewerVideo = container.querySelector<HTMLVideoElement>('.om-sa-media-stage video');
      expect(viewerVideo?.getAttribute('src')).toBe('https://s3.example.test/present-ep2-inline.mp4?sig=inline1');
    });
    const more = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => more.click());
    const viewerDownload = document.querySelector<HTMLAnchorElement>('.om-sa-browser-menu a[download]');
    expect(viewerDownload?.getAttribute('href')).toBe('https://s3.example.test/present-ep2-dl.mp4?sig=dl2');
  });
});
