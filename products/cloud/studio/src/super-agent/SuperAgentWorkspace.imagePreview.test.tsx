// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SUPER_AGENT_API,
  type SuperAgentArtifact,
  type SuperAgentChat,
} from '../../../shared/super-agent';
import { storageKeys, writeStorage } from '../gameHostBoundary/storage';
import { I18nProvider } from '../i18n/I18n';
import { loadExecutionTimelineComponent } from './executionTimelinePreload';
import { clearSuperAgentCache } from './superAgentClient';
import { preloadArtifactBrowserPane, SuperAgentWorkspace } from './SuperAgentWorkspace';

vi.mock('./AgentCanvas', () => ({ default: () => <div>Canvas content</div> }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  closed = false;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((ev: MessageEvent) => void)[]>();
  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (ev: MessageEvent) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  close() {
    this.closed = true;
  }
}

describe('SuperAgentWorkspace standalone image auto-preview readiness (OPEND-8621)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalFetch: typeof fetch;
  let originalEventSource: typeof EventSource | undefined;

  beforeEach(async () => {
    clearSuperAgentCache();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    originalFetch = globalThis.fetch;
    originalEventSource = globalThis.EventSource;
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource);
    await preloadArtifactBrowserPane();
    await loadExecutionTimelineComponent();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    for (const key of storageKeys('session', 'motion.super-agent.viewer-choice.')) {
      writeStorage('session', key, null);
    }
    globalThis.fetch = originalFetch;
    if (originalEventSource) vi.stubGlobal('EventSource', originalEventSource);
    clearSuperAgentCache();
    vi.restoreAllMocks();
  });

  const flush = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise(resolve => setTimeout(resolve, 15));
    });
  };

  const emitChat = async (snapshot: SuperAgentChat) => {
    await act(async () => {
      for (const listener of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
        listener({ data: JSON.stringify(snapshot) } as MessageEvent);
      }
    });
    await flush();
  };

  const baseChat = (id: string, overrides: Partial<SuperAgentChat> = {}): SuperAgentChat => ({
    id,
    title: 'Image Generation',
    intent: 'poster',
    projectKind: 'workspace',
    runtimeId: 'service:pilot',
    engine: 'pilot',
    model: 'default',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    state: 'running',
    approvals: [],
    messages: [{ id: 'u-1', role: 'user', text: 'Draw a witch lit by sparks', createdAt: 1000 }],
    artifacts: [],
    activeArtifactId: undefined,
    ...overrides,
  });

  const renderWorkspace = async (chatId: string) => {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    ));
    await flush();
  };

  it('keeps the canvas active across follow-ups and project deliveries without a layout', async () => {
    const id = '86210000-0000-4000-8000-000000000005';
    const other = '86210000-0000-4000-8000-000000000006';
    let chat = baseChat(id, { canvas: { positions: [], edges: [] } });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats/${other}`) return Response.json({ conversation: baseChat(other) });
      if (url === `${SUPER_AGENT_API}/chats/${id}`) return Response.json({ conversation: chat });
      if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
      return Response.json({ items: [], counts: {} });
    });
    await renderWorkspace(id);
    const selected = () => container.querySelector('.om-sa-canvas-tab [aria-selected="true"]');
    expect(selected()).not.toBeNull();
    const kinds = ['asset-image', 'asset-video', 'asset-audio', 'asset-3d', 'game-project', 'design-project', 'motion-project', 'web'] as const;
    const artifacts: SuperAgentArtifact[] = [];
    for (const [index, kind] of kinds.entries()) {
      const updatedAt = 2000 + index;
      artifacts.push({ id: kind, kind, title: kind, createdAt: updatedAt, updatedAt, projectId: kind,
        ...(kind === 'web' ? { url: '/opentv-app/projects/tv/canvas/main' } : {}) });
      await emitChat(baseChat(id, { updatedAt, artifacts: [...artifacts], activeArtifactId: kind }));
      expect(selected(), kind).not.toBeNull();
      expect(container.querySelectorAll('.om-sa-viewer-tab'), kind).toHaveLength(1);
    }
    await renderWorkspace(other);
    expect(container.querySelector('.om-sa-canvas-tab')).toBeNull();
    chat = baseChat(id, { updatedAt: 3000, artifacts, activeArtifactId: 'game-project' });
    await renderWorkspace(id);
    expect(selected()).not.toBeNull();
    expect(container.querySelectorAll('.om-sa-viewer-tab')).toHaveLength(1);
  });

  it('opens the game tab only on Play game and retains the canvas', async () => {
    const id = '86210000-0000-4000-8000-000000000007';
    const projectId = 'b0789372-b520-472b-acc9-ceca1dabeadf';
    const game: SuperAgentArtifact = {
      id: 'game:' + projectId, kind: 'game-project', title: 'Drift', projectId,
      buildPhase: 'ready', createdAt: 1200, updatedAt: 1300,
    };
    const chat = baseChat(id, {
      canvas: { positions: [], edges: [] }, intent: 'game', state: 'idle',
      artifacts: [game], activeArtifactId: game.id, updatedAt: 1500,
      messages: [
        { id: 'u1', role: 'user', text: 'Make a game', createdAt: 1000 },
        { id: 'a1', role: 'assistant', text: 'Ready', createdAt: 1400, status: 'completed' },
      ],
    });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats/${id}`) return Response.json({ conversation: chat });
      if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
      return Response.json({ items: [], counts: {} });
    });
    await renderWorkspace(id);
    const tabs = () => Array.from(container.querySelectorAll('.om-sa-viewer-tab [role="tab"]'));
    expect(tabs().map(tab => tab.textContent)).toEqual(['Canvas']);
    const play = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-card button'))
      .find(button => button.textContent?.includes('Play'));
    expect(play, container.textContent?.slice(-300)).toBeTruthy();
    await act(async () => { play!.click(); });
    await flush();
    expect(tabs().map(tab => tab.textContent)).toEqual(['Canvas', 'Drift']);
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
  });

  it('defers standalone image auto-preview while the turn is running with an uncommitted pilot-asset URL and opens after Shelf commit', async () => {
    const chatId = '86210000-0000-4000-8000-000000000001';
    const midTurnUrl = `${SUPER_AGENT_API}/file-content?chatId=${chatId}&rootKey=workspace%3A${chatId}&path=assets%2Fwitch_sparks.png&raw=1&v=mjob_witch`;
    const committedUrl = `${SUPER_AGENT_API}/file-content?chatId=${chatId}&rootKey=workspace%3A${chatId}&path=assets%2Fwitch_sparks.png&raw=1&v=rev-101`;
    const runningChat = baseChat(chatId);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats/${chatId}`) return Response.json({ conversation: runningChat });
      if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
      if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return Response.json({ items: [], counts: { projects: 0, assets: 0, brandKits: 0, games: 0 } });
      if (url === midTurnUrl) return new Response('Not found', { status: 404 });
      if (url === committedUrl) return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '1024' } });
      return Response.json({});
    });

    await renderWorkspace(chatId);
    expect(container.querySelector('.om-sa-viewer')).toBeNull();

    const midTurnArtifact: SuperAgentArtifact = {
      id: `pilot-asset:${chatId}:assets/witch_sparks.png`,
      kind: 'asset-image',
      title: 'witch_sparks',
      filePath: 'assets/witch_sparks.png',
      url: midTurnUrl,
      previewUrl: midTurnUrl,
      createdAt: 2000,
      updatedAt: 2000,
      presentedAt: 2000,
    };
    await emitChat({
      ...runningChat,
      state: 'running',
      updatedAt: 2000,
      artifacts: [midTurnArtifact],
      activeArtifactId: midTurnArtifact.id,
      turnActivity: {
        phase: 'thinking',
        startedAt: 1000,
        updatedAt: 2000,
        liveMediaJobs: [{
          id: 'mjob_witch',
          modality: 'image',
          capabilityId: 'text-to-image',
          title: 'witch_sparks',
          state: 'completed',
          stage: 'completed',
          artifactId: midTurnArtifact.id,
          previewUrl: midTurnUrl,
          startedAt: 1100,
          updatedAt: 2000,
          finishedAt: 2000,
        }],
      },
    });

    // Right preview viewer stays closed while turn is still running; left live card stays in quiet remote_ready state.
    expect(container.querySelector('.om-sa-viewer')).toBeNull();
    expect(container.textContent).not.toContain('Could not load image preview');
    await vi.waitFor(() => {
      expect(container.querySelector('.om-sa-live-media-shelf .om-sa-visual-card--live[data-live-stage="remote_ready"]')).not.toBeNull();
    });
    expect(container.querySelector('.om-sa-live-media-shelf .om-sa-visual-card-img')).toBeNull();

    // Once the turn settles and Pilot commits to Shelf (presentedAt unchanged), the viewer opens cleanly.
    const committedArtifact: SuperAgentArtifact = {
      ...midTurnArtifact,
      url: committedUrl,
      previewUrl: committedUrl,
      updatedAt: 3000,
    };
    await emitChat({
      ...runningChat,
      state: 'idle',
      updatedAt: 3000,
      turnActivity: undefined,
      artifacts: [committedArtifact],
      activeArtifactId: committedArtifact.id,
      messages: [
        ...runningChat.messages,
        { id: 'a-1', role: 'assistant', text: 'Your witch portrait is ready.', createdAt: 3001, artifactIds: [committedArtifact.id] },
      ],
    });

    await vi.waitFor(() => {
      expect(container.querySelector('.om-sa-viewer')).not.toBeNull();
      expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(committedUrl);
    });
    expect(container.textContent).not.toContain('Could not load image preview');
  });

  it('does not auto-open when a settled standalone image URL initially returns 404, and opens once bounded retry succeeds', async () => {
    const chatId = '86210000-0000-4000-8000-000000000002';
    const imageUrl = `${SUPER_AGENT_API}/file-content?chatId=${chatId}&rootKey=workspace%3A${chatId}&path=assets%2Fdelayed.png&raw=1&v=rev-201`;
    const runningChat = baseChat(chatId);
    let probeCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats/${chatId}`) return Response.json({ conversation: runningChat });
      if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
      if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return Response.json({ items: [], counts: { projects: 0, assets: 0, brandKits: 0, games: 0 } });
      if (url === imageUrl) {
        probeCalls += 1;
        if (probeCalls === 1) return new Response('Not ready yet', { status: 404 });
        return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '2048' } });
      }
      return Response.json({});
    });

    await renderWorkspace(chatId);
    const artifact: SuperAgentArtifact = {
      id: `pilot-asset:${chatId}:assets/delayed.png`,
      kind: 'asset-image',
      title: 'Glowing Lantern',
      filePath: 'assets/delayed.png',
      url: imageUrl,
      previewUrl: imageUrl,
      createdAt: 2000,
      updatedAt: 2000,
      presentedAt: 2000,
    };
    await emitChat({ ...runningChat, state: 'idle', updatedAt: 2000, artifacts: [artifact], activeArtifactId: artifact.id });

    await vi.waitFor(() => {
      expect(probeCalls).toBe(1);
    });
    expect(container.querySelector('.om-sa-viewer')).toBeNull();

    await vi.waitFor(() => {
      expect(probeCalls).toBeGreaterThanOrEqual(2);
      expect(container.querySelector('.om-sa-viewer')).not.toBeNull();
      expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(imageUrl);
    }, { timeout: 3000 });
  });

  it('fails fast without retries and never auto-opens on a 403 standalone image URL', async () => {
    const chatId = '86210000-0000-4000-8000-000000000003';
    const forbiddenUrl = `${SUPER_AGENT_API}/file-content?chatId=${chatId}&rootKey=workspace%3A${chatId}&path=assets%2Fforbidden.png&raw=1&v=rev-301`;
    const runningChat = baseChat(chatId);
    let probeCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats/${chatId}`) return Response.json({ conversation: runningChat });
      if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
      if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return Response.json({ items: [], counts: { projects: 0, assets: 0, brandKits: 0, games: 0 } });
      if (url === forbiddenUrl) {
        probeCalls += 1;
        return new Response('Forbidden', { status: 403 });
      }
      return Response.json({});
    });

    await renderWorkspace(chatId);
    const artifact: SuperAgentArtifact = {
      id: `pilot-asset:${chatId}:assets/forbidden.png`,
      kind: 'asset-image',
      title: 'Secret Crest',
      filePath: 'assets/forbidden.png',
      url: forbiddenUrl,
      previewUrl: forbiddenUrl,
      createdAt: 2000,
      updatedAt: 2000,
      presentedAt: 2000,
    };
    await emitChat({ ...runningChat, state: 'idle', updatedAt: 2000, artifacts: [artifact], activeArtifactId: artifact.id });

    await vi.waitFor(() => {
      expect(probeCalls).toBe(1);
    });
    expect(container.querySelector('.om-sa-viewer')).toBeNull();
  });

  it('does not reopen an untouched historical image on a text-only follow-up turn', async () => {
    const chatId = '86210000-0000-4000-8000-000000000004';
    const committedUrl = `${SUPER_AGENT_API}/file-content?chatId=${chatId}&rootKey=workspace%3A${chatId}&path=assets%2Fhistorical.png&raw=1&v=rev-10`;
    const historicalArtifact: SuperAgentArtifact = {
      id: `pilot-asset:${chatId}:assets/historical.png`,
      kind: 'asset-image',
      title: 'Historical Witch',
      filePath: 'assets/historical.png',
      url: committedUrl,
      previewUrl: committedUrl,
      createdAt: 1000,
      updatedAt: 1000,
      presentedAt: 1000,
    };
    const initialIdleChat = baseChat(chatId, {
      state: 'idle',
      messages: [
        { id: 'u-1', role: 'user', text: 'Draw a witch', createdAt: 900 },
        { id: 'a-1', role: 'assistant', text: 'Done.', createdAt: 1000, artifactIds: [historicalArtifact.id] },
      ],
      artifacts: [historicalArtifact],
      activeArtifactId: historicalArtifact.id,
    });
    let probeCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats/${chatId}`) return Response.json({ conversation: initialIdleChat });
      if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
      if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return Response.json({ items: [], counts: { projects: 0, assets: 0, brandKits: 0, games: 0 } });
      if (url === committedUrl) {
        probeCalls += 1;
        return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '1024' } });
      }
      return Response.json({});
    });

    await renderWorkspace(chatId);
    expect(container.querySelector('.om-sa-viewer')).toBeNull();

    await emitChat({
      ...initialIdleChat,
      state: 'running',
      updatedAt: 2000,
      messages: [...initialIdleChat.messages, { id: 'u-2', role: 'user', text: 'What color is the hat?', createdAt: 2000 }],
    });
    await emitChat({
      ...initialIdleChat,
      state: 'idle',
      updatedAt: 3000,
      messages: [
        ...initialIdleChat.messages,
        { id: 'u-2', role: 'user', text: 'What color is the hat?', createdAt: 2000 },
        { id: 'a-2', role: 'assistant', text: 'It is deep indigo.', createdAt: 3000 },
      ],
    });

    expect(probeCalls).toBe(0);
    expect(container.querySelector('.om-sa-viewer')).toBeNull();
  });
});
