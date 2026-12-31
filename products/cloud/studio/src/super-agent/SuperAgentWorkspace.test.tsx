// @vitest-environment happy-dom
import { CreationSkillsContext, type CreationLibrary } from '../router/CreationSkillsContext';
import { seedHomeDraft } from './homeDraft.test-utils';
import { typeInComposer, isTemplateCatalogRequest, checkSceneFilters, checkTemplateReplacement } from './motionComposer.test-utils';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, onTestFinished, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import { collectDirtyWorkspaceDrafts } from '../../../shared/workspace-switch-guard';
import { UnsentContent } from '../motion/unsentContent';
import { AgentTasksProvider, useOptionalAgentTasks } from './AgentTasksContext';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentChatSummary, SuperAgentResourceCatalog } from '../../../shared/super-agent';
import { createSampleResources } from './fixtures/workspaceResources';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { ensureLocaleLoaded, translate } from '../i18n/messages';
import { AppSidebar } from '../motion/AppSidebar';
import { communityGames } from '../motion/game/gameCatalog';
import { WorkspaceChromeContext } from '../motion/WorkspaceChromeContext';
import { SUPER_AGENT_API, summarizeSuperAgentChat } from '../../../shared/super-agent';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { writeStorage } from '../gameHostBoundary/storage';
import { clampSuperAgentViewerWidth, stackedArtifactViewerHeight, SuperAgentWorkspace } from './SuperAgentWorkspace';
import { ExecutionTimeline, formatElapsedDuration, SuperAgentLiveProgressDock } from './ExecutionTimeline';
import { SimpleMarkdown } from './SimpleMarkdown';
import {
  buildDesignHiddenDirective,
  DEFAULT_MODE_COMPOSER_OPTIONS,
  formatModePromptPrefix,
  getModeComposerPlaceholder,
} from './ModeComposerControls';
import { SUPER_AGENT_MODES } from './ModeResourceShowcase';
import { registerWorkspaceUploadTests } from './fixtures/workspaceUploadTests';
import { registerWorkspaceMotionDeliverableTests } from './fixtures/workspaceMotionDeliverableTests';
import { ConversationStream } from './ConversationStream';
import { ArtifactBrowserPane } from './ArtifactBrowserPane';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublish/gamePublishStore';
import { clearSuperAgentCache, peekCachedSuperAgentChat } from './superAgentClient';
import { designClient } from '../design/designClient';
import { setClientCacheOverrideForTest } from '../utils/clientCacheMode';
import { subscribeEntitlementModal } from '../motion/entitlementModalBus';
import { dispatchCloudSignOutAccountChanged, setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { setFollowUpBehavior } from '../utils/superAgentPreferences';
import { resetAccountHandoffSessions } from './useAccountHandoff';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { readBuildWait, writeBuildWait } from './buildWaitStore';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Keep the real creation-mode switcher without mounting the full media job history.
vi.mock('../motion/AssetsPage', () => ({
  AssetsPage: ({ studio }: { studio?: import('../motion/CreativeWorkspace').StudioCreation }) => studio?.homeMediaControls?.mode ?? null,
}));

vi.mock('../motion/WebBrowser', async () => {
  const React = await import('react');
  const WebBrowser = React.forwardRef(function MockWebBrowser(
    { url, endpoint, onState }: { url: string; endpoint?: string; onState?: (state: any) => void },
    ref: React.ForwardedRef<any>,
  ) {
    const imgRef = React.useRef<HTMLImageElement>(null);
    React.useEffect(() => {
      onState?.({
        url,
        title: 'Local App',
        canGoBack: true,
        canGoForward: false,
        loading: false,
        colorScheme: 'auto',
        zoom: 1,
        consoleCount: 0,
        errorCount: 0,
      });
    }, [url]);
    React.useImperativeHandle(ref, () => ({
      command: async (action: string, value?: unknown) => ({
        url,
        title: 'Local App',
        canGoBack: true,
        canGoForward: false,
        loading: false,
        colorScheme: action === 'set-color-scheme' ? value : 'auto',
        zoom: action === 'set-zoom' && typeof value === 'number' ? value : 1,
        consoleCount: 0,
        errorCount: 0,
      }),
      inspectAt: async () => ({
        element: {
          tagName: 'button',
          selector: '#hero-btn',
          label: 'Launch',
          htmlPreview: '<button id="hero-btn">Launch</button>',
          styles: { display: 'inline-flex', backgroundColor: 'rgb(0, 0, 0)' },
          rect: { x: 40, y: 50, width: 120, height: 40 },
          viewport: { width: 1280, height: 800 },
          pageUrl: url,
          componentName: 'HeroButton',
          sourceFile: 'src/HeroButton.tsx',
          sourceLine: 24,
        },
        viewport: { width: 1280, height: 800 },
        pageUrl: url,
        pageTitle: 'Local App',
      }),
      screenshot: async () => ({
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        mimeType: 'image/png',
        width: 1280,
        height: 800,
        pageUrl: url,
        pageTitle: 'Local App',
      }),
      getViewport: () => ({ width: 1280, height: 800 }),
      getRenderedImage: () => imgRef.current,
      clearConsole: async () => undefined,
    }));
    return (
      <div data-testid="mock-web-browser" data-endpoint={endpoint ?? ''}>
        <img ref={imgRef} alt={url} />
        {url}
      </div>
    );
  });
  return { WebBrowser };
});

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

const CHAT_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const sampleResources = createSampleResources(['#000000', '#ffffff']);

const sampleChat: SuperAgentChat = {
  id: CHAT_ID,
  title: 'Neon Arcade Build',
  engine: 'codex',
  model: 'gpt-5',
  permissionMode: 'on-request',
  createdAt: 1000,
  updatedAt: 2000,
  state: 'waiting',
  messages: [
    {
      id: 'm1',
      role: 'user',
      text: 'Build me a playable neon game',
      createdAt: 1001,
      attachments: [sampleResources.items[2]],
    },
    {
      id: 'm2',
      role: 'tool',
      text: 'openmotion_design_project: Neon Arcade',
      createdAt: 1002,
      toolEvent: {
        callId: 'c1',
        tool: 'openmotion_design_project',
        label: 'Created HTML design project',
        status: 'completed',
        summary: 'Neon Arcade',
        artifactId: 'design:dproj-1',
        startedAt: 1002,
        finishedAt: 1003,
      },
    },
    {
      id: 'm3',
      role: 'assistant',
      text: 'Created **Neon Arcade** for you.',
      createdAt: 1004,
    },
  ],
  artifacts: [
    {
      id: 'design:dproj-1',
      kind: 'design-project',
      title: 'Neon Arcade',
      subtitle: 'prototype',
      projectId: 'dproj-1',
      scenario: 'prototype',
      entry: 'index.html',
      revision: 'rev-1',
      url: '/motion-api/design/raw/dproj-1/index.html?rev=rev-1',
      createdAt: 1003,
      updatedAt: 1003,
    },
    {
      id: 'asset:asset-img-1:v1',
      kind: 'asset-image',
      title: 'Hero Backdrop',
      subtitle: 'image',
      assetId: 'asset-img-1',
      versionId: 'v1',
      url: '/motion-api/assets/asset-img-1/versions/v1/media',
      downloadUrl: '/motion-api/assets/asset-img-1/versions/v1/media?download=1',
      createdAt: 1005,
      updatedAt: 1005,
    },
  ],
  activeArtifactId: 'design:dproj-1',
  approvals: [
    {
      id: 'appr-1',
      kind: 'generation',
      title: 'Generate media asset',
      detail: '{"prompt":"neon spaceship"}',
    },
  ],
};

let container: HTMLDivElement;
let root: Root;
let originalFetch: typeof fetch;
let originalEventSource: typeof EventSource | undefined;

/**
 * The per-test fetch mocks answer conversation creation and turns as separate requests. Since OPEND-6641 a new
 * conversation's first message travels inside the create request (`turn`), and the server creates the conversation,
 * then starts the turn, and returns the turn's error without keeping the conversation. This plays that server part
 * on top of whichever mock a test installs, so each test keeps asserting the create and turn bodies it expects.
 */
function serveFirstTurnInCreate(mock: typeof fetch): typeof fetch {
  const mocked = mock as unknown as ReturnType<typeof vi.fn>;
  const implementation = typeof mocked.getMockImplementation === 'function' ? mocked.getMockImplementation() : undefined;
  if (!implementation) return mock;
  mocked.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.method === 'POST' && typeof init.body === 'string' && /\/super-agent\/chats$/.test(url.split('?')[0])
      ? JSON.parse(init.body)
      : undefined;
    if (!body?.turn) return implementation(input, init);
    const { turn, ...createBody } = body;
    const created = await mock(input, { ...init, body: JSON.stringify(createBody) });
    if (!created.ok) return created;
    const { conversation } = await created.clone().json() as { conversation: SuperAgentChat };
    const started = await mock(`${url.split('?')[0]}/${conversation.id}/turn`, { ...init, body: JSON.stringify(turn) });
    if (!started.ok) return started;
    const startedBody = await started.clone().json().catch(() => ({})) as { conversation?: SuperAgentChat };
    return new Response(JSON.stringify({ conversation: startedBody.conversation ?? conversation, turnStarted: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  });
  return mock;
}

beforeEach(() => {
  resetAccountHandoffSessions();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  originalFetch = globalThis.fetch;
  let installedFetch = originalFetch;
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    get: () => installedFetch,
    set: (value: typeof fetch) => { installedFetch = serveFirstTurnInCreate(value); },
  });
  originalEventSource = globalThis.EventSource;
  MockEventSource.instances = [];
  (globalThis as any).EventSource = MockEventSource;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      const summaries: SuperAgentChatSummary[] = [
        {
          id: CHAT_ID,
          title: sampleChat.title,
          engine: 'codex',
          state: sampleChat.state,
          artifactCount: sampleChat.artifacts.length,
          messageCount: 2,
          updatedAt: sampleChat.updatedAt,
          createdAt: sampleChat.createdAt,
        },
      ];
      return json({ conversations: summaries });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: sampleChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      return json({ conversation: { ...sampleChat, ...body } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}/approve` && init?.method === 'POST') {
      const next: SuperAgentChat = { ...sampleChat, state: 'running', approvals: [] };
      return json({ conversation: next });
    }
    const projectSummary = {
      id: 'dproj-1', title: 'Neon Arcade', scenario: 'prototype', entry: 'index.html',
      designSystemId: null, templateId: null, source: 'blank', createdAt: 1000, updatedAt: 2000,
      trashedAt: null, revision: 'rev-1', versionId: null, versionLabel: null,
    };
    if (url === '/motion-api/design/projects') {
      return json({ projects: [projectSummary] });
    }
    if (url === '/motion-api/design/projects/dproj-1') {
      return json({
        project: {
          ...projectSummary,
          files: [{ path: 'index.html', size: 120, sha256: 'abc', kind: 'html' }],
          path: '/tmp/dproj-1',
          previewUrl: '/motion-api/design/raw/dproj-1/index.html',
          editorUrl: '/?page=design',
          openComments: 0,
        },
      });
    }
    if (url === '/motion-api/design/projects/dproj-1/files/index.html') {
      return json({ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas>', revision: 'rev-1', size: 42, nextOffset: null });
    }
    return json({});
  }) as any;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('motion.super-agent.read-result.')) localStorage.removeItem(key);
  }
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith('motion.super-agent.viewer-choice.')) sessionStorage.removeItem(key);
  }
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: originalFetch });
  (globalThis as any).EventSource = originalEventSource;
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 10));
  });
}

it('keeps each MP4 source playable when switching directly between export tabs', async () => {
  const artifacts: SuperAgentChat['artifacts'] = ['first', 'second', 'third'].map(jobId => ({
    id: `export:${jobId}`,
    kind: 'motion-export',
    title: 'Motion · MP4',
    jobId,
    downloadUrl: `/api/exports/${jobId}/file`,
    createdAt: 1000,
    updatedAt: 1000,
  }));
  const noop = () => {};
  function Viewer() {
    const [activeTabId, setActiveTabId] = useState(artifacts[0].id);
    return <ArtifactBrowserPane
      chatId={null} artifacts={artifacts} openTabIds={artifacts.map(artifact => artifact.id)}
      activeTabId={activeTabId} expanded={false} workspaceItems={[]}
      onSelectTab={setActiveTabId} onCloseTab={noop} onNewTab={noop} onOpenWebUrl={noop}
      onOpenArtifact={noop} onOpenResource={noop} onToggleExpand={noop} onClosePane={noop}
      onAttachArtifact={noop} onOpenInDesignStudio={noop} onOpenInMotionStudio={noop}
      onOpenInAssets={noop} onOpenInBrandKit={noop}
    />;
  }
  await act(async () => root.render(<I18nProvider initialLocale="en"><Viewer /></I18nProvider>));
  const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  for (const index of [0, 1, 2, 0]) {
    await act(async () => tabs[index].click());
    expect(container.querySelector('video')?.getAttribute('src')).toBe(artifacts[index].downloadUrl);
  }
  const player = container.querySelector('video');
  await act(async () => root.render(null));
  expect(player?.getAttribute('src')).toBeNull();
});

registerWorkspaceMotionDeliverableTests({
  current: () => ({ root, container }),
  chatId: CHAT_ID,
  sampleChat,
  flush,
  latestEventSource: () => MockEventSource.instances.at(-1)!,
});

it('keeps the account card retryable when continuing the conversation is rejected', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const currentChat: SuperAgentChat = {
    ...sampleChat,
    state: 'idle',
    artifacts: [],
    approvals: [],
    activeArtifactId: undefined,
    messages: [
      { id: 'request-media', role: 'user', text: 'Generate a neon spaceship', createdAt: 1001 },
      {
        id: 'blocked-media', role: 'tool', text: 'Sign in required', createdAt: 1002,
        toolEvent: {
          callId: 'blocked-call', tool: 'openmotion_media', label: 'Generate image', status: 'completed',
          actionCard: { id: 'signin-recovery', kind: 'sign_in', entry: 'agent_media_signed_out', provider: 'account' },
        },
      },
      { id: 'explain-block', role: 'assistant', text: 'Sign in to continue.', createdAt: 1003 },
    ],
  };
  const turnBodies: Array<{ text: string; hiddenInstructions: string; attachments: unknown[]; requestId: string }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) return json({ conversation: currentChat });
    if (url === '/motion-api/settings/account') return json({ state: 'signed-in', plan: 'plus', consoleUrl: '' });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}/turn` && init?.method === 'POST') {
      turnBodies.push(JSON.parse(String(init.body)));
      return turnBodies.length === 1 ? json({ error: 'Temporary send failure' }, 503) : json({ conversation: currentChat });
    }
    return fallback(input, init);
  });
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active chatId={CHAT_ID} onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const accountCard = () => container.querySelector('.om-sa-action-card[data-kind="sign_in"]')!;
  const clickCardButton = async (label: string) => {
    const button = Array.from(accountCard().querySelectorAll('button')).find(item => item.textContent === label)!;
    expect(button).toBeTruthy();
    await act(async () => button.click());
    await flush();
  };
  await clickCardButton('Continue');
  expect(accountCard().getAttribute('data-state')).toBe('failed');
  expect(accountCard().textContent).toContain('Could not continue the conversation. Try again.');
  await clickCardButton('Retry');
  expect(accountCard().getAttribute('data-state')).toBe('done');
  expect(turnBodies).toHaveLength(2);
  expect(turnBodies[1].text).toBe('Signed in — please continue.');
  expect(turnBodies[1].hiddenInstructions).toContain('The user just signed in to OpenDesign (plan: plus)');
  // The automatic continuation never carries the composer's unsent draft attachments.
  expect(turnBodies[1].attachments).toEqual([]);
  // A retry replays the same logical continuation, so the gateway can deduplicate it.
  expect(turnBodies[1].requestId).toBe(turnBodies[0].requestId);
});

it('sends a new conversation and its first message in one request, and keeps the draft when the send is refused (OPEND-6641)', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  let refuse = true;
  // A plain function, so the requests are seen exactly as the page sends them.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST' && url.startsWith(`${SUPER_AGENT_API}/chats`)) {
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ url, body });
      if (refuse) {
        return new Response(JSON.stringify({ error: 'Finish an active conversation before starting another' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      const created: SuperAgentChat = {
        ...sampleChat, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', state: 'running', artifacts: [], approvals: [],
        activeArtifactId: undefined, messages: [{ id: 'u1', role: 'user', text: String((body.turn as { text?: string })?.text), createdAt: 1 }],
      };
      return new Response(JSON.stringify({ conversation: created, turnStarted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return fallback(input, init);
  }) as typeof fetch;
  const changeChat = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active chatId={null} onChatIdChange={changeChat}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const editor = getComposerEditor(container);
  await typeInComposer(editor, 'Make a platformer');
  const send = () => container.querySelector<HTMLButtonElement>('.om-sa-composer button[type="submit"], .om-sa-composer button[aria-label="发送"]')!;
  await act(async () => send().click());
  await flush();

  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe(`${SUPER_AGENT_API}/chats`);
  expect(requests[0].body.turn).toMatchObject({ text: 'Make a platformer', requestId: expect.any(String) });
  // The refused send opens no conversation, keeps the draft, and names the cause.
  expect(changeChat).not.toHaveBeenCalled();
  expect(editor.textContent).toContain('Make a platformer');
  await vi.waitFor(() => expect(document.body.textContent).toContain('已有多个对话在进行，请等其中一个结束后再开始新对话'));

  refuse = false;
  await act(async () => send().click());
  await flush();
  expect(requests).toHaveLength(2);
  expect(requests.every(request => !request.url.endsWith('/turn'))).toBe(true);
  expect(changeChat).toHaveBeenCalledWith('cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
});

async function renderNewConversation(chatId: string | null, changeChat: (...args: unknown[]) => void) {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active chatId={chatId} onChatIdChange={changeChat}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
}

async function switchCreationMode(from: string, to: string) {
  const trigger = () => [...container.querySelectorAll<HTMLButtonElement>('.om-creation-mode-trigger')]
    .find(button => button.textContent?.includes(from));
  await vi.waitFor(async () => { await flush(); expect(trigger(), from).toBeTruthy(); }, { timeout: 5000 });
  await act(async () => trigger()!.click());
  await flush();
  const option = document.querySelector<HTMLElement>(`[data-creation-option="${to}"]`);
  expect(option).toBeTruthy();
  await act(async () => option!.click());
  await flush();
}

describe('project conversation drafts', () => {
  const owner = { userId: 'alice', workspaceId: 'one' };
  const secondId = '22222222-2222-4222-8222-222222222222';
  const turns = vi.fn();
  beforeEach(() => {
    turns.mockClear();
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity(owner);
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === SUPER_AGENT_API + '/uploads') return Response.json({
        attachment: { id: 'up-1', kind: 'file', title: 'spec.md', rootKey: 'upload', filePath: 'spec.md' },
      });
      for (const id of [CHAT_ID, secondId]) {
        const conversation = { ...sampleChat, id, state: 'idle', approvals: [], artifacts: [], activeArtifactId: undefined };
        if (url === SUPER_AGENT_API + '/chats/' + id) return Response.json({ conversation });
        if (url === SUPER_AGENT_API + '/chats/' + id + '/turn') {
          turns(id);
          return Response.json({ conversation });
        }
      }
      return fallback(input, init);
    };
  });
  afterEach(() => {
    setPrivateSwrIdentity(null);
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    clearSuperAgentCache();
  });

  async function visit(chatId: string | null, active = Boolean(chatId)) {
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <SuperAgentWorkspace active={active} chatId={chatId} onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
    </I18nProvider>));
    await flush();
  }

  it('keeps one Skill and its brief in Create across image mode and a visit to a different chat', async () => {
    await visit(null, true);
    const brief = 'Keep this Agent brief';
    const expectHome = () => {
      const editor = getComposerEditor();
      expect(editor.textContent).toContain(brief);
      expect(editor.querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
      expect(container.querySelectorAll('.om-sa-composer-tools .om-sa-skill-btn')).toHaveLength(1);
      expect(container.querySelector('.om-home-skills button[aria-pressed="true"]')?.textContent).toContain('Viral video remix');
    };
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-skills button')!.click());
    await vi.waitFor(async () => {
      await flush();
      expect(getComposerEditor().querySelector('.om-sa-inline-mention')).toBeTruthy();
    });
    await typeInComposer(getComposerEditor(), brief);
    expectHome();
    await switchCreationMode('Agent mode', 'image');
    await switchCreationMode('Image generation', 'agent');
    expectHome();
    await visit(CHAT_ID);
    expect(getComposerEditor().textContent).toBe('');
    expect(getComposerEditor().querySelector('.om-sa-inline-mention')).toBeNull();
    await typeInComposer(getComposerEditor(), 'Chat only');
    await visit(null, true);
    expectHome();
    await visit(CHAT_ID);
    expect(getComposerEditor().textContent).toBe('Chat only');
    expect(turns).not.toHaveBeenCalled();
  });

  it('restores each conversation independently after leaving the workspace view', async () => {
    await visit(CHAT_ID);
    await typeInComposer(getComposerEditor(), 'First revision');
    await visit(null);
    await visit(secondId);
    expect(getComposerEditor().textContent).toBe('');
    await typeInComposer(getComposerEditor(), 'Second revision');
    await visit(CHAT_ID);
    expect(getComposerEditor().textContent).toBe('First revision');
    await visit(secondId);
    expect(getComposerEditor().textContent).toBe('Second revision');
  });

  it('does not restore an unsaved queued message edit as a draft after switching conversations', async () => {
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (String(input) !== SUPER_AGENT_API + '/chats/' + CHAT_ID) return fallback(input, init);
      return Response.json({ conversation: {
        ...sampleChat, id: CHAT_ID, state: 'running', approvals: [], artifacts: [], activeArtifactId: undefined,
        queuedMessages: [{ id: 'q-1', text: 'Original follow-up', createdAt: 1000, updatedAt: 1000 }],
      } });
    };
    await visit(CHAT_ID);
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-queue-row button[aria-label="Edit"]')!.click());
    expect(getComposerEditor().textContent).toBe('Original follow-up');
    await typeInComposer(getComposerEditor(), 'Unsaved edit', { clear: true });
    await visit(secondId);
    await visit(CHAT_ID);
    expect(container.querySelector('.om-sa-queue-text')?.textContent).toBe('Original follow-up');
    expect(getComposerEditor().textContent).toBe('');
  });

  it.each([null, { ...owner, userId: 'bob' }, { ...owner, workspaceId: 'two' }])(
    'discards parked text when leaving the owner for %j', async next => {
      await visit(CHAT_ID);
      await typeInComposer(getComposerEditor(), 'Private revision');
      await visit(null);
      await act(async () => { setPrivateSwrIdentity(next); });
      await visit(CHAT_ID);
      expect(getComposerEditor().textContent).toBe('');
      await act(async () => { setPrivateSwrIdentity(owner); });
      await visit(null);
      await visit(CHAT_ID);
      expect(getComposerEditor().textContent).toBe('');
    },
  );

  it('restores an uploaded file only in the conversation that attached it', async () => {
    await visit(CHAT_ID);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const mention = () => getComposerEditor().querySelector('.om-sa-inline-mention')?.textContent;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [new File(['notes'], 'spec.md', { type: 'text/markdown' })], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
    });
    expect(mention()).toContain('spec.md');
    await visit(secondId);
    expect(mention()).toBeUndefined();
    await visit(CHAT_ID);
    expect(mention()).toContain('spec.md');
  });

  it('keeps the current conversation when Settings retains its route ID', async () => {
    await visit(CHAT_ID);
    await typeInComposer(getComposerEditor(), 'Keep this revision');
    await visit(CHAT_ID, false);
    await visit(CHAT_ID);
    expect(getComposerEditor().textContent).toBe('Keep this revision');
  });

  it.each(['own list', 'shared sidebar'])('asks before discarding text waiting in another conversation, until it is deleted from the %s', async list => {
    let tasks: ReturnType<typeof useOptionalAgentTasks> = null;
    const Tasks = () => { tasks = useOptionalAgentTasks(); return null; };
    const unsent = { checks: new Set<() => boolean>(), request: vi.fn() };
    const asksOnSignout = () => [...unsent.checks].some(check => check());
    const workspace = (chatId: string | null, active: boolean) => (
      <SuperAgentWorkspace active={active} chatId={chatId} onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
    );
    const open = async (chatId: string | null, active = true) => {
      await act(async () => root.render(<UnsentContent.Provider value={unsent}><I18nProvider initialLocale="en">
        {list === 'own list' ? workspace(chatId, active)
          : <AgentTasksProvider activeChatId={chatId}><Tasks />{workspace(chatId, active)}</AgentTasksProvider>}
      </I18nProvider></UnsentContent.Provider>));
      await flush();
    };
    await open(CHAT_ID);
    expect(asksOnSignout()).toBe(false);
    await typeInComposer(getComposerEditor(), 'Waiting revision');
    await open(null, false);
    expect(collectDirtyWorkspaceDrafts()).toEqual([expect.objectContaining({ text: 'Waiting revision' })]);
    await open(secondId);
    expect(getComposerEditor().textContent).toBe('');
    expect(asksOnSignout()).toBe(true);
    expect(collectDirtyWorkspaceDrafts()).toEqual([expect.objectContaining({ text: 'Waiting revision' })]);

    if (list === 'shared sidebar') await act(async () => { await tasks!.remove(CHAT_ID); });
    else {
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Conversation actions"]')!.click());
      await flush();
      await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find(item => item.textContent?.includes('Delete conversation'))!.click());
      await flush();
      await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find(button => button.textContent?.trim() === 'Delete')!.click());
      await flush();
    }
    expect(asksOnSignout()).toBe(false);
    expect(collectDirtyWorkspaceDrafts()).toEqual([]);
  });

  it('never restores a submitted draft', async () => {
    await visit(CHAT_ID);
    await typeInComposer(getComposerEditor(), 'Send this revision');
    await visit(null);
    await visit(CHAT_ID);
    expect(getComposerEditor().textContent).toBe('Send this revision');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    expect(turns).toHaveBeenCalledExactlyOnceWith(CHAT_ID);
    await visit(null);
    await visit(CHAT_ID);
    expect(getComposerEditor().textContent).toBe('');
  });
});

it('keeps the Agent composer interactive when the conversation list fails', async () => {
  const sidebar = vi.spyOn(await import('./ConversationSidebar'), 'ConversationSidebar')
    .mockImplementation(() => { throw new Error('sidebar'); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await renderNewConversation(null, vi.fn());
  const editor = getComposerEditor(container);
  sidebar.mockImplementation(() => <aside>Recovered conversations</aside>);
  await act(async () => container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(container.textContent).toContain('Recovered conversations');
  expect(getComposerEditor(container)).toBe(editor);
});

it('recovers the Agent preview independently of the open conversation', async () => {
  await renderNewConversation(CHAT_ID, vi.fn());
  const editor = getComposerEditor(container);
  const readPreference = vi.spyOn(await import('../motion/game/gameAudioPref'), 'readGameAudioPref')
    .mockImplementation(() => { throw new Error('viewer initialization'); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Artifact Viewer"]')!.click());
  const retry = '.om-sa-viewer-slot [role="alert"] button';
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector(retry)).toBeTruthy();
  });
  expect(getComposerEditor(container)).toBe(editor);
  readPreference.mockRestore();
  await act(async () => container.querySelector<HTMLButtonElement>(retry)!.click());
  expect(container.querySelector('.om-sa-viewer')).toBeTruthy();
  expect(getComposerEditor(container)).toBe(editor);
});

it('keeps unedited starter prompt, parked studio drafts, and guest draft across embedded/popup/stale-scope auth hydration', async () => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  // Seed a stale expired scope in localStorage to verify unverified cold-tab scope clearing does not wipe a guest draft.
  localStorage.setItem('om:swr:v1:private-scope', 'expired:workspace');
  const modal = vi.fn();
  const unsubscribe = subscribeEntitlementModal(modal);
  const draftKey = 'om:sa-guest-send-draft';
  onTestFinished(() => {
    unsubscribe();
    sessionStorage.removeItem(draftKey);
    localStorage.removeItem('om:swr:v1:private-scope');
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
  });

  const changeChat = vi.fn();
  await renderNewConversation(null, changeChat);
  await seedHomeDraft('Product launch film');
  const starterText = getComposerEditor(container).textContent ?? '';
  expect(starterText.length).toBeGreaterThan(20);

  // Stale cold-tab scope timeout clears to null without wiping the guest's active draft.
  await act(async () => { setPrivateSwrIdentity(null); });
  expect(getComposerEditor(container).textContent).toBe(starterText);

  // Guest clicks Send -> embedded sign-in writes GUEST_SEND_DRAFT_KEY and signs in in place.
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  modal.mock.calls[0][0].onBeforeAuthRedirect();
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (/\/account\/summary(?:\?|$)/.test(String(input))) return Response.json({
      authenticated: true, user: { id: 'signed-in' }, activeWorkspace: { id: 'ws-1' }, billing: { plan: 'free' },
    });
    return fallback(input, init);
  });
  await act(async () => {
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity({ userId: 'signed-in', workspaceId: 'ws-1' });
  });
  expect(sessionStorage.getItem(draftKey)).toBeNull();
  expect(getComposerEditor(container).textContent).toBe(starterText);
  expect(container.querySelector('.om-sa-template-chip')?.textContent).toContain('Product launch film');
  expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.disabled).toBe(false);
});

it('parks vertical studio drafts when opening a feature mode and never resurrects a Create starter on Clear mode', async () => {
  const changeChat = vi.fn();
  const renderWithMode = async (requestedMode: 'motion' | 'coding' | null) => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode={requestedMode}
            onChatIdChange={changeChat}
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
    await flush();
  };

  // 1. Motion Studio draft must not leak into Coding and must survive round-trip.
  await renderWithMode('motion');
  await typeInComposer(getComposerEditor(container), 'Motion Studio unique brief');
  await renderWithMode('coding');
  expect(getComposerEditor(container).textContent).toBe('');
  await renderWithMode('motion');
  expect(getComposerEditor(container).textContent).toBe('Motion Studio unique brief');

  // 2. Picking a Create starter, switching to Coding, typing an unrelated prompt, then Clear mode must not resurrect the starter.
  await renderWithMode(null);
  await seedHomeDraft('Product launch film');
  expect(container.querySelector('.om-sa-template-chip')?.textContent).toContain('Product launch film');
  await renderWithMode('coding');
  await typeInComposer(getComposerEditor(container), 'Explain React hooks');
  const clearModeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Clear mode"]');
  expect(clearModeBtn).not.toBeNull();
  await act(async () => clearModeBtn!.click());
  await flush();
  expect(container.querySelector('.om-sa-template-chip')).toBeNull();
});

async function chooseComposerMention(title: string) {
  await typeInComposer(getComposerEditor(container), ' @' + title.split(' ')[0]);
  const option = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')]
    .find(row => row.textContent?.includes(title));
  await vi.waitFor(async () => {
    await flush();
    expect(option()).toBeDefined();
  }, { timeout: 3000 });
  await act(async () => option()!.click());
  await flush();
}

it('clears an active Create starter template when the user explicitly attaches another template via @', async () => {
  clearSuperAgentCache();
  const turns = vi.fn();
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      return Response.json({ conversation: { ...sampleChat, id: 'chat-k6', state: 'running', messages: [] }, turnStarted: true });
    }
    if (url === `${SUPER_AGENT_API}/chats/chat-k6/turn` && init?.method === 'POST') {
      turns(JSON.parse(String(init.body)));
      return Response.json({ conversation: { ...sampleChat, id: 'chat-k6', state: 'running', messages: [] } });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return Response.json({
        ...sampleResources,
        items: [
          ...sampleResources.items,
          { id: 'custom-saas-kit', kind: 'design-template', title: 'SaaS Dashboard Kit', subtitle: 'prototype', scenario: 'prototype' },
        ],
      });
    }
    return fallback(input, init);
  });
  await renderNewConversation(null, vi.fn());
  await seedHomeDraft('Interactive brand site');
  expect(container.querySelector('.om-sa-template-chip')?.textContent).toContain('Interactive brand site');

  await chooseComposerMention('SaaS Dashboard Kit');
  expect(container.querySelector('.om-sa-template-chip')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  await vi.waitFor(() => expect(turns).toHaveBeenCalledTimes(1));
  const turnBody = turns.mock.calls[0][0] as { attachments?: Array<{ kind: string; id: string }>; hiddenInstructions?: string };
  const sentAtts = turnBody.attachments ?? [];
  expect(sentAtts.filter(a => a.kind === 'design-template').map(a => a.id)).toEqual(['custom-saas-kit']);
  expect(turnBody.hiddenInstructions ?? '').not.toContain('lovable-aesthetics');
});

it.each(['embedded', 'hosted'])('keeps the guest prompt through %s sign-in and refresh, then clears it on account switch', async method => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  setPrivateSwrIdentity(null);
  const modal = vi.fn();
  const unsubscribe = subscribeEntitlementModal(modal);
  const draftKey = 'om:sa-guest-send-draft';
  onTestFinished(() => {
    unsubscribe();
    sessionStorage.removeItem(draftKey);
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
  });

  const changeChat = vi.fn();
  await renderNewConversation(null, changeChat);
  const prompt = 'Build a canyon glider race.';
  await typeInComposer(getComposerEditor(container), prompt);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  modal.mock.calls[0][0].onBeforeAuthRedirect();
  if (method === 'hosted') {
    // The return page may mount before the first account summary has resolved.
    await act(async () => root.render(null));
    setCloudAuthHint('unknown');
    await renderNewConversation(null, changeChat);
    expect(getComposerEditor(container).textContent).toBe('');
  }
  expect(JSON.parse(sessionStorage.getItem(draftKey)!)).toMatchObject({ text: prompt });

  // The model picker verifies the signed-in account again on the refresh notification.
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (/\/account\/summary(?:\?|$)/.test(String(input))) return Response.json({
      authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'workspace' }, billing: { plan: 'free' },
    });
    return fallback(input, init);
  });
  await act(async () => {
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'workspace' });
  });
  expect(sessionStorage.getItem(draftKey)).toBeNull();
  expect(getComposerEditor(container).textContent).toBe(prompt);
  await act(async () => { window.dispatchEvent(new Event('motion:account-changed')); });
  await flush();
  expect(getComposerEditor(container).textContent).toBe(prompt);
  expect(changeChat).not.toHaveBeenCalled();

  await act(async () => { setPrivateSwrIdentity({ userId: 'second', workspaceId: 'workspace' }); });
  expect(getComposerEditor(container).textContent).toBe('');
});

it('does not pull the user back to a first send that finishes after they opened another conversation (OPEND-6641)', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const createdId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  let release!: () => void;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && String(input) === `${SUPER_AGENT_API}/chats`) {
      await new Promise<void>(resolve => { release = resolve; });
      const created: SuperAgentChat = { ...sampleChat, id: createdId, state: 'running', artifacts: [], approvals: [], activeArtifactId: undefined };
      return new Response(JSON.stringify({ conversation: created, turnStarted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return fallback(input, init);
  }) as typeof fetch;
  const changeChat = vi.fn();
  await renderNewConversation(null, changeChat);
  await typeInComposer(getComposerEditor(container), 'Make a platformer');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));

  await renderNewConversation(CHAT_ID, changeChat);
  await act(async () => { release(); });
  await flush();

  expect(changeChat).not.toHaveBeenCalledWith(createdId, true);
});

it('does not restore a failed first send into the conversation the user opened meanwhile (OPEND-6641)', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  let release!: () => void;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && String(input) === `${SUPER_AGENT_API}/chats`) {
      await new Promise<void>(resolve => { release = resolve; });
      return new Response(JSON.stringify({ error: 'Finish an active conversation before starting another' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }
    return fallback(input, init);
  }) as typeof fetch;
  const changeChat = vi.fn();
  await renderNewConversation(null, changeChat);
  await typeInComposer(getComposerEditor(container), 'Make a platformer');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));

  await renderNewConversation(CHAT_ID, changeChat);
  await act(async () => { release(); });
  await flush();

  expect(getComposerEditor(container).textContent).not.toContain('Make a platformer');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Finish an active conversation before starting another'));
});

it('starts the first message itself when the server ignored it during a rolling deploy (OPEND-6641)', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const createdId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST' && url.startsWith(`${SUPER_AGENT_API}/chats`)) {
      const body = JSON.parse(String(init.body || '{}'));
      posts.push({ url, body });
      // An older server answers creation only, without `turnStarted`.
      const conversation: SuperAgentChat = { ...sampleChat, id: createdId, state: url.endsWith('/turn') ? 'running' : 'idle', messages: [], artifacts: [], approvals: [], activeArtifactId: undefined };
      return new Response(JSON.stringify({ conversation }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return fallback(input, init);
  }) as typeof fetch;
  await renderNewConversation(null, vi.fn());
  await typeInComposer(getComposerEditor(container), 'Make a platformer');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await flush();

  expect(posts.map(post => post.url)).toEqual([`${SUPER_AGENT_API}/chats`, `${SUPER_AGENT_API}/chats/${createdId}/turn`]);
  expect(posts[1].body).toEqual(posts[0].body.turn);
});

it('republishes the same target once after signing in from the publish card', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const currentChat: SuperAgentChat = {
    ...sampleChat,
    state: 'idle',
    artifacts: [],
    approvals: [],
    activeArtifactId: undefined,
    messages: [
      { id: 'request-publish', role: 'user', text: 'Publish my game', createdAt: 1001 },
      {
        id: 'blocked-publish', role: 'tool', text: 'OPENDESIGN_SIGN_IN_REQUIRED', createdAt: 1002,
        toolEvent: {
          callId: 'publish-call', tool: 'openmotion_assets_use', label: 'Publish game', status: 'failed',
          actionCard: { id: 'action:web_publish_sign_in:game:g-1', kind: 'web_publish_sign_in', entry: 'agent_media_signed_out', provider: 'account', targetKind: 'game', targetId: 'g-1' },
        },
      },
      { id: 'explain-publish', role: 'assistant', text: 'Sign in to publish.', createdAt: 1003 },
    ],
  };
  const onOpenProviderSettings = vi.fn();
  const turnBodies: Array<{ text: string; hiddenInstructions: string; attachments: unknown[]; requestId: string }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) return json({ conversation: currentChat });
    // A Free account can publish: the card must not route it through plans.
    if (url === '/motion-api/settings/account') return json({ state: 'signed-in', plan: 'free', consoleUrl: '' });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}/turn` && init?.method === 'POST') {
      turnBodies.push(JSON.parse(String(init.body)));
      return json({ conversation: currentChat });
    }
    return fallback(input, init);
  });
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active chatId={CHAT_ID} onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
          onOpenProviderSettings={onOpenProviderSettings}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const publishCard = () => container.querySelector('.om-sa-action-card[data-kind="web_publish_sign_in"]')!;
  const button = Array.from(publishCard().querySelectorAll('button')).find(item => item.textContent === 'Publish again')!;
  expect(button).toBeTruthy();
  await act(async () => button.click());
  await flush();
  expect(publishCard().getAttribute('data-state')).toBe('done');
  expect(onOpenProviderSettings).not.toHaveBeenCalled();
  expect(turnBodies).toHaveLength(1);
  expect(turnBodies[0].text).toBe('Signed in — please publish again.');
  expect(turnBodies[0].hiddenInstructions).toContain('Retry the web publish that failed with sign-in required');
  expect(turnBodies[0].hiddenInstructions).toContain('(target: game g-1)');
  expect(turnBodies[0].hiddenInstructions).toContain('Do not regenerate, rebuild or edit the content first');
  expect(turnBodies[0].hiddenInstructions).not.toContain('media generation');
  expect(turnBodies[0].attachments).toEqual([]);
  expect(turnBodies[0].requestId).toMatch(/^sa-resume-/);
});

function getComposerEditor(rootEl: ParentNode = container): HTMLElement {
  return rootEl.querySelector<HTMLElement>('.om-sa-composer .om-sa-composer-editor')!;
}

it.each([
  ['Product launch film', 'Introduce our headphones in 30 seconds.', 'motion', 'motion-46f34492-8ba1-4ba5-ac6e-4b4a13c80373'],
  ['Interactive brand site', 'Replace the properties with boutique hotels.', 'design', 'velar-luxury-real-estate'],
])('submits a rewritten Create brief with the selected %s project', async (label, brief, mode, id) => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const turns: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === 'POST' && String(input) === `${SUPER_AGENT_API}/chats`) {
      turns.push(JSON.parse(String(init.body)).turn);
      return Response.json({ conversation: sampleChat, turnStarted: true });
    }
    return fallback(input, init);
  };
  await renderNewConversation(null, vi.fn());
  await seedHomeDraft(label);
  await flush();
  await typeInComposer(getComposerEditor(), brief, { clear: true });
  expect(turns).toHaveLength(0);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  expect(turns[0]).toMatchObject({
    text: brief,
    mode,
    attachments: [{ kind: `${mode}-template`, id }],
  });
});

it('keeps the home upload tile separate from the workspace resources menu', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flush();

  expect(container.querySelector('.om-sa-home-hero')?.textContent).toBe('What would you like to create today?');
  const homeComposer = container.querySelector<HTMLElement>('.om-sa-home-hero + .om-sa-dock-slot')!;
  expect(homeComposer?.querySelector('.om-sa-composer-editor')).toBeTruthy();
  expect(homeComposer?.querySelector('.om-sa-example-text')?.textContent).toBeTruthy();
  expect(homeComposer?.querySelector('.om-sa-example-hint kbd')?.textContent).toBe('Tab');
  const examples = homeComposer.nextElementSibling!;
  expect(examples.querySelectorAll('.om-home-skills [aria-pressed]')).toHaveLength(5);
  expect(examples.querySelector('.om-home-task-toggle, .om-sa-prompt-starters')).toBeNull();
  expect(examples.nextElementSibling?.classList.contains('om-sa-starter-grid')).toBe(true);
  expect(container.querySelector('.om-sa-home')?.textContent).not.toContain('Explore more');
  expect(container.querySelector('.om-sa-stream > .om-sa-stream-head')).toBeTruthy();
  expect(container.querySelector('.om-sa-center-slot [aria-label="Artifact Viewer"]')).toBeNull();
  expect(container.querySelector('.om-sa-stream > .om-sa-composer-placement')).toBeNull();
  expect(container.querySelector('.om-sa-home canvas')).toBeNull();
  expect(container.querySelector('.om-sa-home')?.textContent).not.toContain('My creations');
  expect([...container.querySelectorAll('.om-sa-starter-card')].map(node => node.querySelector('strong')?.textContent ?? node.getAttribute('aria-label'))).toEqual([
    'One sentence.\nOne mini-game.', 'Video reproduction', 'Design Studio', 'HappyWan',
    'Motion Studio', 'Seedance 2.6', 'Interactive Prototype',
  ]);

  // No standalone Resources entry button in the stream header
  const standaloneResBtn = [...document.querySelectorAll('.om-sa-stream-head button')].find(
    b => b.getAttribute('aria-label') === 'Resources',
  );
  expect(standaloneResBtn).toBeUndefined();

  const upload = container.querySelector<HTMLButtonElement>('.om-sa-motion-media-add[aria-label="Upload media"]')!;
  await act(async () => upload.click());
  await flush();
  const uploadActions = [...document.querySelectorAll('[role="menuitem"]')];
  expect(uploadActions.map(action => action.textContent)).toEqual(['Upload files', 'Add from asset library']);
  await act(async () => upload.click());
  await flush();

  // The creation home uses the compact menu and its project submenu.
  const plusBtn = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Attach workspace resources',
  ) as HTMLButtonElement;
  expect(plusBtn).toBeTruthy();
  await act(async () => plusBtn.click());
  await flush();

  const menu = document.querySelector<HTMLElement>('.om-sa-mention-menu[data-source="design-attachments"]')!;
  expect(menu.querySelector('input')).toBeNull();
  const actions = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  expect(actions.map(action => action.textContent)).toEqual([
    'Brand Kit', 'Reference other projects', 'Templates',
  ]);
  const projectAction = actions.find(action => action.textContent === 'Reference other projects')!;
  await act(async () => projectAction.click());
  const projects = document.querySelector<HTMLElement>('[data-composer-submenu][data-source="projects"]')!;
  await vi.waitFor(async () => {
    await flush();
    expect(projects.querySelector('[role="option"]')?.textContent).toContain('Neon Arcade');
  }, { timeout: 3000 });
  await act(async () => projects.querySelector<HTMLButtonElement>('[role="option"]')!.click());
  const confirm = [...projects.querySelectorAll('button')].find(button => button.textContent === 'Reference project')!;
  await act(async () => confirm.click());
  await flush();

  expect(document.querySelector('.om-sa-composer .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');

  // An inline mention stays in the user's paragraph while examples change below it.
  const pick = async (label: string) => {
    await seedHomeDraft(label);
    await flush();
  };
  const editor = getComposerEditor();
  await pick('Product launch film');
  expect(editor.querySelector('p:first-child .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');
  expect(editor.querySelector('p:last-of-type')?.textContent).toContain('Aesthetics');
  const launchDraft = editor.textContent;
  await pick('Product launch film');
  expect(editor.querySelector('.om-sa-inline-mention')?.textContent).toContain('Neon Arcade');
  expect(editor.textContent).toBe(launchDraft);
  await typeInComposer(editor, ' Use the gold logo.');
  const edited = editor.textContent;
  expect(edited).toContain('Use the gold logo.');
  await pick('Interactive brand site');
  expect(editor.textContent).toContain(edited);
  expect(editor.querySelector('p:last-of-type')?.textContent).toContain('Velar');
  await pick('Product detail page');
  expect(editor.textContent).toContain(edited);
  expect(editor.textContent).not.toContain('Velar');
  expect(editor.querySelector('p:last-of-type')?.textContent).toContain('Aura Pro');
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  expect(editor.querySelector('.om-sa-inline-mention')?.textContent).toContain('Neon Arcade');

  // The dock follows the editor edge, even while the example row is still on screen.
  const scroll = container.querySelector<HTMLElement>('.om-sa-messages')!;
  Object.defineProperty(scroll, 'clientHeight', { value: 600 });
  vi.spyOn(homeComposer, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - scroll.scrollTop, 700, 154));
  const scrollTo = async (top: number) => act(async () => {
    scroll.scrollTop = top;
    scroll.dispatchEvent(new Event('scroll'));
  });
  const draft = editor.textContent;
  await scrollTo(253);
  expect(homeComposer.dataset.position).toBe('inline');
  await scrollTo(254);
  expect(homeComposer.dataset.position).toBe('compact');
  expect(editor.closest('[inert]')).toBeTruthy();
  const summary = homeComposer.querySelector<HTMLButtonElement>('.om-home-compact button')!;
  expect(summary.textContent).toContain('Aura Pro');
  await act(async () => summary.click());
  expect(homeComposer.dataset.position).toBe('expanded');
  await scrollTo(400);
  expect(homeComposer.dataset.position).toBe('compact');
  await scrollTo(0);
  expect(homeComposer.dataset.position).toBe('inline');
  expect(getComposerEditor()).toBe(editor);
  expect(editor.textContent).toBe(draft);
  expect(editor.querySelector('.om-sa-inline-mention')?.textContent).toContain('Neon Arcade');
});

async function renderSkillLibraryHost(setup?: () => Promise<void>, failFirstTurn = false) {
  const setDetailOpen = vi.fn();
  const { turnBodies } = setupDesignStudioMocks({ failFirstTurn });
  await setup?.();
  const changeChat = vi.fn();
  function CreationHost() {
    const [library, open] = useState<CreationLibrary | null>(null);
    return (
      <CreationSkillsContext.Provider value={library => {
        open(library);
        return () => open(current => current === library ? null : current);
      }}>
        <SuperAgentWorkspace active chatId={null} onChatIdChange={changeChat}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
        {library?.render(() => open(null), setDetailOpen)}
      </CreationSkillsContext.Provider>
    );
  }
  const renderHost = () => act(async () => root.render(<I18nProvider initialLocale="en"><CreationHost /></I18nProvider>));
  await renderHost();
  await flush();
  return { changeChat, setDetailOpen, renderHost, turnBodies };
}

it.each(['close', 'back'])('opens and closes Skill details in a media thread via %s', async action => {
  const threads = await import('../composer/mediaThreads');
  const useThreads = threads.useMediaThreads;
  const thread: import('../composer/mediaThreads').MediaThread = {
    id: 'image-thread', turns: [{ kind: 'image', scene: 'text-to-image', ids: ['image-turn'] }],
  };
  let inThread = true;
  const spy = vi.spyOn(threads, 'useMediaThreads').mockImplementation(() => ({ ...useThreads(false), active: inThread ? thread : undefined }));
  onTestFinished(() => { spy.mockRestore(); });
  const account = await import('../motion/AccountSettings');
  const workspace = (id: string) => ({ id, slug: id, name: id, role: 'owner' as const });
  let current = workspace('team');
  const signIn = async () => {
    const fallback = globalThis.fetch;
    setCachedCloudDisklessMode(true);
    onTestFinished(() => {
      setCachedCloudDisklessMode(null);
      setCloudAuthHint(null);
      setPrivateSwrIdentity(null);
      account.resetAccountSummaryCacheForTest();
      clearSuperAgentCache();
    });
    globalThis.fetch = async (input, init) => /\/account\/summary(?:\?|$)/.test(String(input))
      ? Response.json({ authenticated: true, user: { id: 'alice' }, activeWorkspace: current, billing: { plan: 'free' } })
      : fallback(input, init);
    expect((await account.syncHostedAccountAfterSignIn())?.state).toBe('signed-in');
  };
  const { changeChat, setDetailOpen, renderHost } = await renderSkillLibraryHost(action === 'close' ? signIn : undefined);
  await switchCreationMode('Image generation', 'agent');
  const brief = action === 'back' ? 'Keep this image thread brief' : '';
  if (brief) await typeInComposer(getComposerEditor(), brief);
  const card = () => container.querySelector<HTMLButtonElement>('.om-skill-open[aria-label="Editorial Layout Skill"]');
  async function openPreview() {
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-skill-btn')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.om-skill-scenes button')!.click());
    await vi.waitFor(() => expect(card()).toBeTruthy());
    await act(async () => card()!.click());
    await flush();
  }
  await openPreview();
  expect(setDetailOpen).toHaveBeenLastCalledWith(true);
  const dialog = document.querySelector<HTMLElement>('.om-creation-skill-dialog');
  expect(dialog?.querySelector('h2')?.textContent).toBe('Editorial Layout Skill');
  await typeInComposer(dialog!.querySelector<HTMLElement>('.om-sa-composer-editor')!, 'Private preview');
  if (action === 'back') {
    inThread = false;
    await renderHost();
  } else {
    await act(async () => dialog!.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
  }
  await flush();
  expect(setDetailOpen).toHaveBeenLastCalledWith(false);
  expect(document.querySelector('.om-creation-skill-dialog')).toBeNull();
  if (inThread) {
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-skills header [aria-label="Close"]')!.click());
    await flush();
    expect(getComposerEditor().textContent).toBe('');
    expect(collectDirtyWorkspaceDrafts()).toContainEqual(expect.objectContaining({ text: 'Private preview' }));
    for (const id of ['personal', 'team']) {
      current = workspace(id);
      await act(async () => account.syncHostedActiveWorkspace(current));
      await flush();
      expect(collectDirtyWorkspaceDrafts().some(draft => draft.text === 'Private preview')).toBe(id === 'team');
    }
  } else {
    expect(card()).toBeFalsy();
    expect(getComposerEditor().textContent).toBe('');
    await typeInComposer(getComposerEditor(), 'New Create brief');
    expect(getComposerEditor().textContent).toBe('New Create brief');
    inThread = true;
    await renderHost();
    await flush();
    await switchCreationMode('Image generation', 'agent');
    expect(getComposerEditor().textContent).toBe(brief);
  }
  if (!container.querySelector('.om-sa-skill-btn')) await switchCreationMode('Image generation', 'agent');
  await openPreview();
  expect(document.querySelector('.om-creation-skill-dialog .om-sa-composer-editor')?.textContent).toBe('Private preview');
  expect(changeChat).not.toHaveBeenCalled();
});

it.each(['More skills', 'Skill picker All'])('opens the skills page via %s and switches skills without duplicating the mention', async entry => {
  const { changeChat } = await renderSkillLibraryHost();
  const buttons = container.querySelectorAll<HTMLButtonElement>('.om-home-skills button');
  for (const index of [0, 1, 1, 2]) {
    await act(async () => buttons[index].click());
    await vi.waitFor(async () => {
      await flush();
      expect(getComposerEditor(container).querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
    }, { timeout: 5000 });
    expect(buttons[index].getAttribute('aria-pressed')).toBe('true');
    const editor = getComposerEditor(container);
    const hint = ['Upload a reference video', 'Upload start and end frames', 'Upload 1–3 product photos'][index];
    expect(editor.getAttribute('data-placeholder')).toContain(hint);
    expect(editor.style.getPropertyValue('--inline-placeholder')).toContain(hint);
    expect(editor.textContent).not.toContain(hint);
  }
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-remove-skill')!.click());
  await flush();
  expect(getComposerEditor(container).querySelector('.om-sa-inline-mention')).toBeNull();
  await typeInComposer(getComposerEditor(container), 'Keep this brief');
  await act(async () => buttons[0].click());
  await flush();
  expect(getComposerEditor(container).style.getPropertyValue('--inline-placeholder')).toBe('');
  if (entry === 'More skills') {
    await act(async () => buttons[5].click());
  } else {
    const trigger = container.querySelector<HTMLButtonElement>('.om-sa-composer-tools .om-sa-skill-btn')!;
    await act(async () => trigger.click());
    const all = document.querySelector<HTMLButtonElement>('.om-skill-scenes button')!;
    expect(all.textContent).toContain('All');
    await act(async () => all.click());
    expect(document.querySelector('[data-skill-scenes]')).toBeNull();
  }
  const library = '.om-creation-skills';
  await vi.waitFor(() => expect(container.querySelector(library)?.textContent).toContain('Editorial Layout Skill'));
  const rail = container.querySelector(library + ' header [data-studio-filter-rail] [role="tablist"]')!;
  const active = () => rail.querySelector('[aria-selected="true"]');
  expect(active()?.textContent).toBe('All');
  const select = async (label: string) => {
    const tab = [...rail.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(node => node.textContent === label)!;
    await act(async () => tab.click());
    expect(active()).toBe(tab);
    expect(container.querySelector(library + ' [role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(tab.id);
  };
  await select('E-commerce & sales');
  expect(container.querySelector(library)?.textContent).not.toContain('Editorial Layout Skill');
  expect(rail.closest('.om-horizontal-rail[data-plain-arrows]')).toBeTruthy();
  expect(rail.querySelector('.om-sfr-more-trigger')).toBeNull();
  await select('Games & fun');
  await select('All');
  expect(container.querySelector(library)?.textContent).toContain('Design style library');
  const search = container.querySelector<HTMLInputElement>(library + ' input')!;
  for (const query of ['Sale countdown', 'openmotion-sale-countdown', '大促倒计时', '']) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(() => expect(container.querySelector(library + ' .om-skill-open[aria-label="Sale countdown"]')).toBeTruthy());
    expect(container.querySelector(library)?.textContent?.includes('Editorial Layout Skill')).toBe(!query);
  }
  const card = [...container.querySelectorAll(library + ' article')].find(node => node.textContent?.includes('Editorial Layout Skill'))!;
  await act(async () => card.querySelector<HTMLButtonElement>('button[aria-label="Use Editorial Layout Skill"]')!.click());
  await flush();
  expect(container.querySelector(library)).toBeNull();
  expect(getComposerEditor(container).textContent).toContain('Keep this brief');
  expect(getComposerEditor(container).querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
  expect(getComposerEditor(container).textContent).toContain('Editorial Layout Skill');
  expect(changeChat).not.toHaveBeenCalled();
  expect(document.querySelector('[data-skill-scenes]')).toBeNull();
});

it.each(['@', 'paste', 'multi-paste'])('accepts a Tab example after removing a skill replaced through %s', async source => {
  setupDesignStudioMocks();
  await renderNewConversation(null, vi.fn());
  await act(async () => container.querySelector<HTMLButtonElement>('.om-home-skills button')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(getComposerEditor().querySelector('.om-sa-inline-mention')).toBeTruthy();
  });
  const editor = getComposerEditor();
  if (source === '@') {
    await typeInComposer(editor, '@Editorial');
    const option = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')]
      .find(row => row.textContent?.includes('Editorial Layout Skill'));
    await vi.waitFor(async () => { await flush(); expect(option()).toBeTruthy(); }, { timeout: 3000 });
    await act(async () => option()!.click());
  } else {
    const { COMPOSER_FRAGMENT_MIME } = await import('./composerInput');
    const skills = source === 'multi-paste' ? ['Other', 'Campaign'] : ['Campaign'];
    const fragment = JSON.stringify({
      autoSpaceAfter: skills.map((_, index) => 2 * index),
      segments: skills.flatMap(label => [
        { type: 'mention', attachmentKey: `workflow:${label.toLowerCase()}:`, label, kind: 'workflow' },
        { type: 'text', text: ' ' },
      ]),
      mentions: skills.map(title => ({ kind: 'workflow', id: title.toLowerCase(), title })),
    });
    await act(async () => {
      editor.focus();
      editor.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
      }));
    });
  }
  await flush();
  expect(editor.querySelector('.om-sa-inline-mention')?.textContent).toContain(source === '@' ? 'Editorial' : 'Campaign');
  await act(async () => editor.querySelector<HTMLButtonElement>('.om-sa-remove-skill')!.click());
  await flush();
  expect(editor.textContent).toBe('');
  await act(async () => {
    editor.focus();
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  });
  await flush();
  expect(editor.textContent?.trim()).toBeTruthy();
});

it('replaces a recommended skill through @ in the submitted Create turn', async () => {
  const { turnBodies } = setupDesignStudioMocks();
  await renderNewConversation(null, vi.fn());
  await act(async () => container.querySelector<HTMLButtonElement>('.om-home-skills button')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(getComposerEditor(container).querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
  });
  const editor = getComposerEditor(container);
  await typeInComposer(editor, 'Keep the brief @Editorial');
  const option = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')]
    .find(row => row.textContent?.includes('Editorial Layout Skill'));
  await vi.waitFor(async () => { await flush(); expect(option()).toBeTruthy(); }, { timeout: 3000 });
  await act(async () => option()!.click());
  await flush();
  expect(editor.querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await flush();
  expect(turnBodies).toHaveLength(1);
  expect(turnBodies[0].attachments).toEqual([expect.objectContaining({ id: 'design-editorial' })]);
  expect(turnBodies[0].segments.filter((segment: { type: string }) => segment.type === 'mention'))
    .toEqual([expect.objectContaining({ label: 'Editorial Layout Skill' })]);
  expect(turnBodies[0].text).toContain('Keep the brief');
  expect(JSON.stringify(turnBodies[0])).not.toContain('viral-video-remix');
});

it.each([
  ['@', 'Keep ', '-20 degrees! 🎉'], ['@', 'Keep ', '，保持🌡️'], ['@', 'Keep ', '🙂!'], ['@', 'Keep ', '  two spaces'],
  ['paste', '', '-20 degrees'], ['paste', 'Keep ', '-5 degrees!'], ['paste', '横向 ', '，保持🌡️'],
  ['paste', 'Keep ', '🙂!'], ['paste', 'Keep ', '  two spaces'],
])('preserves the brief around %s skill replacement in "%s%s" on send and retry', async (source, prefix, suffix) => {
  const { turnBodies } = setupDesignStudioMocks({ failFirstTurn: true });
  await renderNewConversation(null, vi.fn());
  await act(async () => container.querySelector<HTMLButtonElement>('.om-home-skills button')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(getComposerEditor(container).querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
  });
  const editor = getComposerEditor(container);
  const target = source === 'paste' ? 'OLD' : '';
  await typeInComposer(editor, prefix + target + suffix);
  const textNode = [...editor.querySelectorAll('*')].flatMap(el => [...el.childNodes])
    .find((n): n is Text => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').endsWith(target + suffix))!;
  const insertAt = textNode.length - suffix.length - target.length;
  const range = document.createRange();
  range.setStart(textNode, insertAt);
  range.setEnd(textNode, insertAt + target.length);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  if (source === 'paste') {
    const { COMPOSER_FRAGMENT_MIME } = await import('./composerInput');
    const fragment = JSON.stringify({
      mentions: [{ kind: 'design-skill', id: 'design-editorial', title: 'Editorial Layout Skill' }],
      segments: [{ type: 'mention', kind: 'design-skill', attachmentKey: 'design-skill:design-editorial:', label: 'Editorial Layout Skill' }],
    });
    await act(async () => { document.dispatchEvent(new Event('selectionchange')); });
    await act(async () => {
      editor.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
      }));
    });
    await flush();
  } else {
    await act(async () => {
      textNode.insertData(insertAt, '@Editorial');
      range.setStart(textNode, insertAt + '@Editorial'.length);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '@Editorial' }));
    });
    await flush();

    const option = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')]
      .find(row => row.textContent?.includes('Editorial Layout Skill'));
    await vi.waitFor(async () => { await flush(); expect(option()).toBeTruthy(); }, { timeout: 3000 });
    await act(async () => option()!.click());
    await flush();
  }
  const tail = source === 'paste' || suffix.startsWith(' ') ? suffix : ' ' + suffix;
  for (const attempt of [0, 1]) {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    await flush();
    expect(turnBodies).toHaveLength(attempt + 1);
    expect(turnBodies[attempt].text).toBe(prefix + '@Editorial Layout Skill' + tail);
    expect(turnBodies[attempt].attachments).toEqual([expect.objectContaining({ id: 'design-editorial' })]);
    expect(turnBodies[attempt].segments).toEqual([
      ...(prefix ? [{ type: 'text', text: prefix }] : []),
      expect.objectContaining({ type: 'mention', label: 'Editorial Layout Skill' }),
      { type: 'text', text: tail },
    ]);
    expect(JSON.stringify(turnBodies[attempt])).not.toContain('viral-video-remix');
  }
});

it.each([
  ...['cut', 'remove', 'switch and remove', 'paste another'].map(action => [action, 'Frames 1', ' 20', '']),
  ...['cut space then chip', 'restore then cut both'].flatMap(action =>
    [' ', ' temporary'].flatMap(selected => [
      [action, 'Frames 1', ' 20', selected],
      [action, '4', ' 8K shots', selected],
    ])),
])('preserves the space between numbers on %s and retry (%s%s, cut "%s")', async (action, prefix, suffix, selected) => {
  const { turnBodies } = setupDesignStudioMocks({ failFirstTurn: true });
  await renderNewConversation(null, vi.fn());
  await act(async () => getComposerEditor().focus());
  await vi.waitFor(async () => {
    await flush();
    expect(getComposerEditor().hasAttribute('data-lexical-editor')).toBe(true);
  }, { timeout: 5000 });
  const editor = getComposerEditor(container);
  await typeInComposer(editor, prefix + suffix);
  const { COMPOSER_FRAGMENT_MIME } = await import('./composerInput');
  const paste = async (title: string, at: string, trailing = '') => {
    const text = [...editor.querySelectorAll('*')].flatMap(el => [...el.childNodes])
      .find((n): n is Text => n.nodeType === Node.TEXT_NODE && n.textContent!.includes(at))!;
    const index = text.data.indexOf(at);
    await act(async () => {
      window.getSelection()!.setBaseAndExtent(text, index, text, index);
      document.dispatchEvent(new Event('selectionchange'));
    });
    const fragment = JSON.stringify({
      mentions: [{ kind: 'workflow', id: title, title }],
      segments: [
        { type: 'mention', kind: 'workflow', attachmentKey: 'workflow:' + title + ':', label: title },
        ...(trailing ? [{ type: 'text', text: trailing }] : []),
      ],
      autoSpaceAfter: trailing ? [0] : [],
    });
    await act(async () => {
      editor.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
      }));
    });
    await flush();
  };
  const cut = async (range: Range, expected: string) => {
    await act(async () => {
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    const setData = vi.fn();
    await act(async () => {
      editor.dispatchEvent(Object.assign(new Event('cut', { bubbles: true, cancelable: true }), {
        clipboardData: { setData },
      }));
    });
    expect(setData).toHaveBeenCalledWith('text/plain', expected);
  };
  await paste('First', suffix, selected);
  if (action === 'restore then cut both') {
    const { getNearestEditorFromDOMNode } = await import('lexical');
    const lexical = getNearestEditorFromDOMNode(editor)!;
    const saved = JSON.stringify(lexical.getEditorState());
    await act(async () => lexical.setEditorState(lexical.parseEditorState(saved)));
  }
  if (selected) {
    expect(editor.textContent).toBe(prefix + 'First' + selected + suffix);
    const space = editor.querySelector('.om-sa-mention-slot')!.nextSibling!.firstChild!;
    const range = document.createRange();
    range.setStart(space, 0);
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    walker.currentNode = space;
    let remaining = selected.length;
    while (remaining > walker.currentNode.textContent!.length) {
      remaining -= walker.currentNode.textContent!.length;
      if (!walker.nextNode()) throw new Error('Missing pasted text');
    }
    range.setEnd(walker.currentNode, remaining);
    await cut(range, selected);
  }
  expect(editor.textContent).toBe(prefix + 'First' + suffix);
  if (action === 'paste another') {
    await paste('Next', 'Frames');
  } else if (action === 'cut' || selected) {
    const range = document.createRange();
    range.selectNode(editor.querySelector('.om-sa-mention-slot')!);
    await cut(range, '@First');
  } else {
    if (action === 'switch and remove') {
      await act(async () => container.querySelector<HTMLButtonElement>('.om-home-skills button')!.click());
      await flush();
    }
    await act(async () => editor.querySelector<HTMLButtonElement>('.om-sa-remove-skill')!.click());
    await flush();
  }
  for (const attempt of [0, 1]) {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    await flush();
    expect(turnBodies[attempt].text).toBe((action === 'paste another' ? '@Next' : '') + prefix + suffix);
    expect(turnBodies[attempt].attachments ?? []).toEqual(action === 'paste another' ? [expect.objectContaining({ id: 'Next' })] : []);
  }
});

it.each([
  ['Frames 1', ' 20', '', 'skill only'],
  ['Render 4', ' 8K', 'shots', 'skill only'],
  ...['skill only', 'skill first', 'image first'].flatMap(order => [
    ['Create 2', '', '30-second clips', order],
    ['Render 4', '', '8K shots', order],
  ]),
])('keeps text typed around the skill separator on removal, restore and retry: %s%s %s (%s)', async (prefix, inserted, tail, order) => {
  const { turnBodies } = setupDesignStudioMocks({ failFirstTurn: true });
  await renderNewConversation(null, vi.fn());
  await act(async () => getComposerEditor().focus());
  await vi.waitFor(async () => {
    await flush();
    expect(getComposerEditor().hasAttribute('data-lexical-editor')).toBe(true);
  }, { timeout: 5000 });
  const editor = getComposerEditor();
  await typeInComposer(editor, prefix);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-home-skills button')!.click());
  await flush();
  const { $getRoot, $isElementNode, $isTextNode, getNearestEditorFromDOMNode } = await import('lexical');
  const lexical = getNearestEditorFromDOMNode(editor)!;
  const typeAtSeparator = async (offset: number, text: string) => {
    await act(async () => lexical.update(() => {
      const paragraph = $getRoot().getFirstChildOrThrow();
      const separator = $isElementNode(paragraph) ? paragraph.getChildAtIndex(2) : null;
      if (!$isTextNode(separator)) throw new Error('Expected a space after the skill');
      separator.select(offset, offset).insertText(text);
    }));
  };
  if (tail) await typeAtSeparator(1, tail);
  if (inserted) await typeAtSeparator(0, inserted);
  if (order !== 'skill only') {
    const { COMPOSER_FRAGMENT_MIME } = await import('./composerInput');
    const fragment = JSON.stringify({
      mentions: [{ id: 'photo', kind: 'file', title: 'photo.png', mimeType: 'image/png' }],
      segments: [{ type: 'mention', attachmentKey: 'file:photo:', kind: 'file', label: 'photo.png' }],
    });
    await act(async () => lexical.update(() => {
      const last = $getRoot().getLastDescendant();
      if (!$isTextNode(last)) throw new Error('Missing brief after the skill');
      last.select(0, 0);
    }));
    await act(async () => {
      editor.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
      }));
    });
  }
  const saved = JSON.stringify(lexical.getEditorState());
  await act(async () => lexical.setEditorState(lexical.parseEditorState(saved)));
  const removeImage = async () => {
    const image = editor.querySelector('[data-mention-key="file:photo:"]')!;
    const range = document.createRange();
    range.selectNode(image);
    await act(async () => {
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await act(async () => {
      editor.dispatchEvent(Object.assign(new Event('cut', { bubbles: true, cancelable: true }), {
        clipboardData: { setData: vi.fn() },
      }));
    });
    await flush();
    expect(editor.contains(image)).toBe(false);
  };
  if (order === 'image first') await removeImage();
  await act(async () => editor.querySelector<HTMLButtonElement>('.om-sa-remove-skill')!.click());
  await flush();
  if (order === 'skill first') await removeImage();
  const expected = (prefix + inserted + ' ' + tail).trim();
  expect(editor.textContent?.trim()).toBe(expected);
  for (const attempt of [0, 1]) {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    await flush();
    expect(turnBodies[attempt].text).toBe(expected);
    expect(turnBodies[attempt].attachments ?? []).toEqual([]);
  }
});

it.each(['Create', 'preview'].flatMap(view => [
  [view, 'Create 2', '30-second clips', 'start'],
  [view, 'Render 4', '8K shots', 'start'],
  [view, 'Render 4', '8K shots', 'end'],
  [view, 'Keep  ', 'two spaces', 'start'],
  [view, 'Create 2', '30-second clips', 'backward'],
  [view, 'Render 4', '8K shots', 'chip only'],
]))('keeps the paste boundary in %s after filtering skills, restoring and retrying: %s / %s (%s)', async (view, prefix, tail, edge) => {
  const { turnBodies } = await renderSkillLibraryHost(undefined, true);
  const preview = view === 'preview';
  const dialog = () => document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
  if (preview) {
    await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-home-skills button')[5].click());
    const card = () => container.querySelector<HTMLButtonElement>('.om-skill-open[aria-label="Editorial Layout Skill"]');
    await vi.waitFor(() => expect(card()).toBeTruthy());
    await act(async () => card()!.click());
    await flush();
  }
  const input = () => preview ? dialog().querySelector<HTMLElement>('.om-sa-composer-editor')! : getComposerEditor();
  await act(async () => input().focus());
  await vi.waitFor(async () => {
    await flush();
    expect(input().hasAttribute('data-lexical-editor')).toBe(true);
  }, { timeout: 5000 });
  const editor = input();
  const chipOnly = edge === 'chip only';
  const atStart = edge !== 'end';
  const original = chipOnly ? prefix + 'OLD' + tail : edge === 'backward' ? prefix + 'OLD' : atStart ? prefix : tail;
  await typeInComposer(editor, original);
  const { $getRoot, $isTextNode, getNearestEditorFromDOMNode } = await import('lexical');
  const lexical = getNearestEditorFromDOMNode(editor)!;
  await act(async () => lexical.update(() => {
    if (edge === 'backward' || chipOnly) {
      const text = $getRoot().getLastDescendant();
      if (!$isTextNode(text)) throw new Error('Missing destination text');
      text.select(prefix.length + 3, prefix.length);
    } else if (atStart) $getRoot().selectEnd();
    else $getRoot().selectStart();
  }));
  const { COMPOSER_FRAGMENT_MIME } = await import('./composerInput');
  const mentions = (preview ? ['First'] : ['First', 'Last']).map(title => ({ kind: 'workflow', id: title, title }));
  const chips = mentions.map(({ kind, id, title }) => ({ type: 'mention', kind, label: title, attachmentKey: 'workflow:' + id + ':' }));
  const fragment = JSON.stringify({
    mentions,
    autoSpaceAfter: [atStart ? 0 : 1],
    segments: [
      ...(!atStart ? [{ type: 'text', text: prefix }] : []),
      chips[0], { type: 'text', text: ' ' }, ...chips.slice(1),
      ...(atStart && !chipOnly ? [{ type: 'text', text: tail }] : []),
    ],
  });
  await act(async () => {
    editor.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
    }));
  });
  const saved = JSON.stringify(lexical.getEditorState());
  await act(async () => lexical.setEditorState(lexical.parseEditorState(saved)));
  await flush();
  expect(editor.querySelectorAll('.om-sa-inline-mention')).toHaveLength(preview ? 0 : 1);
  if (!preview) {
    expect(editor.querySelector('.om-sa-inline-mention')?.textContent).toBe('Last');
    await act(async () => editor.querySelector<HTMLButtonElement>('.om-sa-remove-skill')!.click());
    await flush();
  }
  const expected = chipOnly && preview ? original : prefix + (prefix.endsWith(' ') ? '' : ' ') + tail;
  expect(editor.textContent).toBe(expected);
  for (const attempt of [0, 1]) {
    await act(async () => (preview ? dialog() : container).querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    await flush();
    expect(turnBodies[attempt].text).toBe((preview ? '@Editorial Layout Skill ' : '') + expected);
    expect(turnBodies[attempt].attachments ?? []).toEqual(preview ? [expect.objectContaining({ id: 'design-editorial' })] : []);
  }
});

it('opens the home Skill picker and inserts a selected skill into the Agent draft', async () => {
  setupDesignStudioMocks();
  await renderNewConversation(null, vi.fn());
  const trigger = container.querySelector<HTMLButtonElement>('.om-sa-composer-tools .om-sa-skill-btn')!;
  expect(trigger.textContent).toBe('Skill');
  await act(async () => trigger.click());
  await vi.waitFor(() => expect(document.querySelectorAll('.om-skill-scenes button')).toHaveLength(7));
  expect(document.querySelector('[data-skill-scenes] [role="searchbox"]')).toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-skill-scenes button')!.click());
  await vi.waitFor(() => expect(document.querySelector('[data-skill-scenes]')?.textContent).toContain('Editorial Layout Skill'));
  expect(document.querySelector('[data-skill-scenes]')?.textContent).toContain('Design style library');
  const picker = '[data-composer-submenu][data-source="skills"]';
  await vi.waitFor(() => expect(document.querySelector(picker)?.textContent).toContain('Editorial Layout Skill'));
  const option = [...document.querySelectorAll<HTMLElement>(`${picker} [role="option"]`)]
    .find(item => item.textContent?.includes('Editorial Layout Skill'))!;
  await act(async () => option.click());
  expect(document.querySelector(picker)).toBeNull();
  expect(getComposerEditor(container).querySelector('.om-sa-inline-mention')?.textContent).toContain('Editorial Layout Skill');
});

it('keeps background task status in one slot and shows a dot only for an unread result', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const task: SuperAgentChatSummary = {
    id: CHAT_ID,
    title: 'Background task',
    intent: 'game',
    engine: 'codex',
    pinned: true,
    state: 'running',
    artifactCount: 1,
    messageCount: 2,
    lastTurnId: 'turn-1',
    updatedAt: 1000,
    createdAt: 1000,
  };
  const fallbackFetch = globalThis.fetch;
  const getTask = vi.fn(() => new Response(JSON.stringify({
    conversation: {
      ...sampleChat, ...task, artifacts: [], approvals: [],
      requestReceipts: [{ requestId: task.lastTurnId, inputHash: 'test' }],
    },
  })));
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats`) return new Response(JSON.stringify({ conversations: [task] }));
    if (url === `${SUPER_AGENT_API}/chats/${task.id}`) return getTask();
    return fallbackFetch(input, init);
  };

  const onChatIdChange = vi.fn();
  const render = (chatId: string | null, key = 'workspace', active = true) => act(async () => {
    root.render(
      <I18nProvider key={key} initialLocale="en">
        <SuperAgentWorkspace
          active={active}
          chatId={chatId}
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

  try {
    clearSuperAgentCache();
    setClientCacheOverrideForTest(true);
    await render(null);
    const pinnedRow = () => container.querySelector<HTMLButtonElement>('.om-sa-chat-group[aria-label="Pinned"] .om-sa-chat-row-btn')!;
    const row = pinnedRow();
    const status = row.lastElementChild!;
    expect(status.matches('.om-sa-chat-status[data-state="running"]')).toBe(true);
    expect(status.querySelector('[data-odui-icon="loader-4-line"]')).toBeTruthy();
    expect(row.querySelector('.om-sa-chat-dot')).toBeNull();
    expect(row.querySelector('.om-sa-chat-count')).toBeNull();

    task.state = 'waiting';
    task.updatedAt++;
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(status.matches('.om-badge[data-state="waiting"]')).toBe(true);
    expect(status.textContent).toBe('Approval needed');
    expect(peekCachedSuperAgentChat(CHAT_ID)?.state).toBe('waiting');
    expect(status.querySelector('svg')).toBeNull();
    expect(row.querySelector('.om-sa-chat-dot')).toBeNull();

    task.state = 'idle';
    task.updatedAt++;
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(row.lastElementChild).toBe(status);
    expect(status.getAttribute('data-state')).toBe('completed');
    expect(peekCachedSuperAgentChat(CHAT_ID)?.state).toBe('idle');
    expect(status.querySelector('.om-sa-chat-dot')).toBeTruthy();
    expect(status.querySelector('svg')).toBeNull();
    expect(row.querySelector('.om-sa-chat-icon-wrap .om-sa-chat-dot')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(getTask).toHaveBeenCalledTimes(2);
    await render(null, 'workspace', false);
    await render(null);
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeTruthy();
    expect(getTask).toHaveBeenCalledTimes(2);
    clearSuperAgentCache();
    setClientCacheOverrideForTest(null);

    await act(async () => row.click());
    expect(onChatIdChange).toHaveBeenCalledWith(CHAT_ID);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await render(CHAT_ID);
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeTruthy();
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeNull();

    task.title = 'Renamed task';
    task.updatedAt++;
    await render(null, 'reloaded');
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeNull();

    task.lastTurnId = 'turn-2';
    task.updatedAt++;
    await render(null, 'new-result');
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeTruthy();

    task.state = 'failed';
    task.updatedAt++;
    await render(CHAT_ID, 'stopped-result');
    expect(pinnedRow().querySelector('.om-sa-chat-status-badge[data-state="failed"]')?.textContent).toBe('Stopped');
    expect(container.querySelector('.om-sa-head-status-badge')?.textContent).toBe('Stopped');
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeNull();
  } finally {
    clearSuperAgentCache();
    setClientCacheOverrideForTest(null);
    vi.useRealTimers();
  }
});

it('localizes creation mode introductions, prompt ideas, and composer guidance in Chinese', () => {
  const t = (key: string) => translate('zh-CN', key);
  for (const mode of SUPER_AGENT_MODES) {
    const copy = [
      t(mode.label),
      t(mode.title),
      ...(mode.subtitle ? [t(mode.subtitle)] : []),
      getModeComposerPlaceholder(mode, DEFAULT_MODE_COMPOSER_OPTIONS, t),
      ...mode.quickIdeas.flatMap(idea => [t(idea.title), t(idea.prompt)]),
    ];
    for (const label of copy) expect(label).toMatch(/[\u3400-\u9fff]/u);
  }
});

it('shows Chinese image controls and keeps the design draft while docking the composer', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="image"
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
  await flush();

  expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('从视觉大片到交互 HTML，一站式设计');
  expect(container.querySelector('[role="tablist"]')?.textContent).toContain('文生图');
  expect(container.querySelector('[role="tablist"]')?.textContent).toContain('多图融合');
  const example = container.querySelector<HTMLButtonElement>('.om-sa-showcase-card')!;
  expect(example.textContent).toContain('GPT Image 2.6 · 图片');
  const composer = getComposerEditor(container);
  expect(composer.getAttribute('data-placeholder')).toMatch(/[\u3400-\u9fff]/u);
  expect(container.querySelector('.om-sa-example-hint')?.textContent).toContain('Tab');
  await act(async () => example.click());
  expect(composer.textContent).toMatch(/[\u3400-\u9fff]/u);
  // Generic image/design template cards trigger the light sweep only, not the game Remix border glow.
  expect(container.querySelector('.om-sa-template-sweep')).not.toBeNull();
  expect(container.querySelector('[data-testid="composer-remix-glow"]')).toBeNull();

  const group = container.querySelector('.om-sa-mode-composer-group')!;
  const slot = group.querySelector<HTMLElement>('.om-sa-dock-slot')!;
  expect(slot.contains(composer)).toBe(true);
  expect(group.querySelector('.om-sa-prompt-starters')).toBeNull();
  expect(group.nextElementSibling?.querySelector('h3')?.textContent).toBe('探索模板');
  const scroll = container.querySelector<HTMLElement>('.om-sa-messages')!;
  Object.defineProperty(scroll, 'clientHeight', { value: 600 });
  vi.spyOn(slot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - scroll.scrollTop, 700, 150));
  async function scrollTo(top: number) {
    await act(async () => {
      scroll.scrollTop = top;
      scroll.dispatchEvent(new Event('scroll'));
    });
  }
  await scrollTo(350);
  expect(slot.dataset.position).toBe('compact');
  expect(composer.closest('[inert]')).toBeTruthy();
  const summary = slot.querySelector<HTMLButtonElement>('.om-sa-dock-summary')!;
  expect(summary.textContent).toBe(composer.textContent);
  expect(slot.querySelector<HTMLButtonElement>(':scope .om-sa-dock-frame > .om-sa-send-btn')?.disabled).toBe(false);
  await act(async () => summary.click());
  expect(slot.dataset.position).toBe('expanded');
  const initialText = composer.textContent;
  const second = container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')[1];
  await act(async () => second.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(slot.dataset.position).toBe('expanded');
  await act(async () => second.click());
  expect(slot.dataset.position).toBe('expanded');
  expect(composer.textContent).not.toBe(initialText);
  expect(getComposerEditor(slot)).toBe(composer);
  await scrollTo(400);
  expect(slot.dataset.position).toBe('compact');
  await scrollTo(0);
  expect(slot.dataset.position).toBe('inline');

  const qualityTrigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
    btn => btn.getAttribute('aria-label')?.startsWith('参数设置'),
  )!;
  await act(async () => qualityTrigger.click());

  const parameters = document.querySelector('.om-sa-mode-popover[role="dialog"]');
  expect(parameters?.textContent).toContain('质量');
  expect(parameters?.textContent).toContain('高');
  expect(parameters?.textContent).toContain('生成数量');
  expect(parameters?.textContent).toContain('高级参数');
  const paramPills = [...(parameters?.querySelectorAll('.om-sa-popover-pill') ?? [])].map(el => el.textContent?.trim());
  for (const count of ['1', '2', '4']) expect(paramPills).toContain(count);

  expect(container.querySelector('.om-sa-active-mode-pill')).toBeNull();
});

it('shows the localized Game Studio capsule with Game selected and preserves the draft when changing modes', async () => {
  const onChangeRequestedMode = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          isGameStudioRoute
          chatId={null}
          requestedMode="game"
          onChangeRequestedMode={onChangeRequestedMode}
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
  await flush();
  const composer = getComposerEditor(container);
  await typeInComposer(composer, '做一个赛车游戏');
  const draft = composer.textContent;
  // Dedicated studios (Design / Game) hide the redundant cross-studio mode switcher pill.
  expect(container.querySelector('[role="combobox"][aria-label="创作模式"]')).toBeNull();

  // Lightweight Agent modes retain the creation mode switcher and preserve drafts across mode switches,
  // while the Game Studio draft remains parked separately.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="research"
          onChangeRequestedMode={onChangeRequestedMode}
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
  await flush();
  expect(getComposerEditor(container).textContent).toBe('');
  const researchDraft = '分析近期小游戏趋势';
  await typeInComposer(getComposerEditor(container), researchDraft);
  const modeSelect = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="创作模式"]')!;
  expect(modeSelect.textContent).toBe('深度研究');
  await act(async () => modeSelect.click());
  const modes = [...document.querySelectorAll<HTMLElement>('.om-sa-creation-mode-menu [role="option"]')];
  expect(modes.map(option => option.textContent)).toEqual([
    '深度研究', '数据可视化', '编程任务', '动态视频', '音频与音效', '电影镜头',
  ]);
  expect(modes.find(option => option.textContent === '深度研究')?.getAttribute('aria-selected')).toBe('true');
  const audio = modes.find(option => option.textContent === '音频与音效')!;
  await act(async () => audio.click());
  expect(onChangeRequestedMode).toHaveBeenCalledWith('audio');
  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('audio');
  expect(getComposerEditor(container).textContent).toBe(researchDraft);
  // Returning to Game Studio restores its separate parked draft.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          isGameStudioRoute
          chatId={null}
          requestedMode="game"
          onChangeRequestedMode={onChangeRequestedMode}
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
  await flush();
  expect(getComposerEditor(container).textContent).toBe(draft);
});

it('follows the selected Motion scene without overriding manual template browsing or the draft', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (isTemplateCatalogRequest(input)) {
      return Response.json({ next: null, items: [
        { id: 'film', title: 'Launch film', uses: ['Product launch'], tags: ['Text animation'], ratio: '9:16' },
        { id: 'mark', title: 'Logo reveal', uses: ['Brand promotion'], tags: [] },
        { id: 'type', title: 'Type sequence', styles: ['Text animation'], tags: [] },
        { id: 'demo', title: 'Demo', uses: ['Product demo'], tags: [] },
        { id: 'other', title: 'Fundraising', uses: ['Fundraising'], tags: [] },
      ] });
    }
    return originalFetch(input, init);
  };
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={null} requestedMode="motion" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
      </I18nProvider>,
    );
  });
  await flush();
  const draft = getComposerEditor();
  await typeInComposer(draft, 'Keep the colors.');
  await checkSceneFilters(container, draft);
});

it.each([undefined, ' Animate paper cutouts. '])('replaces the Motion template chip and prompt together while preserving the user draft with style %j', async styleDescription => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (isTemplateCatalogRequest(input)) {
      return Response.json({ next: null, items: [
        { id: 'product', kind: 'prism', title: 'Product reveal', uses: ['Product launch'], description: 'Reveal the product.', styleDescription: 'Use soft light.', tags: [] },
        { id: 'paper', title: 'Paper collage', description: 'Animate paper cutouts.', styleDescription, tags: [] },
      ] });
    }
    return originalFetch(input, init);
  };
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={null} requestedMode="motion" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
      </I18nProvider>,
    );
  });
  await flush();
  const draft = getComposerEditor();
  const [first, second] = container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card');
  await typeInComposer(draft, 'Keep my brand colors.');
  await checkTemplateReplacement(container, draft, first, second);
});

it('keeps the Motion media picker and parameters without a second plus button', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={null} requestedMode="motion" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
      </I18nProvider>,
    );
  });
  await flush();
  const panel = container.querySelector<HTMLElement>('[data-odui-component="prompt-input"]')!;
  expect(panel.contains(getComposerEditor())).toBe(true);
  expect(panel.querySelector('textarea')?.disabled).toBe(true);
  expect(panel.querySelectorAll('[contenteditable="true"]')).toHaveLength(1);
  expect(container.querySelector('[data-mention-trigger="plus"]')).toBeNull();
  expect(container.querySelector('[data-motion-params]')).not.toBeNull();
  const media = container.querySelector<HTMLButtonElement>('.om-sa-motion-media-add')!;
  await act(async () => media.click());
  await vi.waitFor(() => {
    const menu = document.querySelector('[role="menu"]');
    expect(menu?.textContent).toContain('Upload files');
    expect(menu?.textContent).toContain('Add from asset library');
  });
});

it.each(['motion', 'media'] as const)('shows the correct %s controls and supports editable templates', async requestedMode => {
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/motion-api/models/capabilities') {
      return new Response(JSON.stringify({ routes: { video: 'fixture-video' }, providers: [] }));
    }
    if (url.startsWith('/motion-api/models?')) {
      return new Response(JSON.stringify({
        models: [
          { id: 'alternate-video', modelId: 'alternate-video', label: 'Alternate Video', provider: 'fixture', modality: 'video', mode: 'text-to-video' },
          { id: 'fixture-video', modelId: 'fixture-video', label: 'Fixture Video', provider: 'fixture', modality: 'video', mode: 'text-to-video' },
        ],
        nextOffset: null,
      }));
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return new Response(JSON.stringify({
        ...sampleResources,
        items: [{ id: 'motion-template', kind: 'motion-template', title: 'Editable timeline' }],
      }));
    }
    return fallbackFetch(input, init);
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode={requestedMode}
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
  await flush();

  const bar = container.querySelector('.om-sa-composer-top-bar')!;
  const engineTrigger = () => bar.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')[0];
  const parameters = () => container.querySelector('.om-sa-mode-param-trigger')?.textContent;

  if (requestedMode === 'motion') {
    expect(bar).toBeNull();
    expect(parameters()).toBe('Parameter settings');
    await typeInComposer(getComposerEditor(), 'Use @');
  } else {
    expect(engineTrigger().textContent).toContain('AI Video');
    const modelTrigger = () => bar.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')[1];
    const label = () => modelTrigger().querySelector('.om-sa-composer-top-pill-label')?.textContent;
    expect(label()).toBe('Fixture Video');
    expect(modelTrigger().hasAttribute('data-active')).toBe(true);
    expect(modelTrigger().querySelector('.om-sa-mode-param-avatar .om-avatar')).toBeTruthy();

    await act(async () => modelTrigger().click());
    const options = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mode-model-row')];
    expect(options.map(option => option.querySelector('strong')?.textContent)).toEqual(['Alternate Video', 'Fixture Video']);
    expect(options[1].getAttribute('aria-selected')).toBe('true');

    await act(async () => options[0].click());
    expect(label()).toBe('Alternate Video');
    expect(bar.textContent).toContain('5s');

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  }
  await vi.waitFor(async () => {
    await flush();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Editable timeline'))).toBe(true);
  }, { timeout: 3000 });
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('Editable timeline'))!.click();
  });
  if (requestedMode === 'media') expect(engineTrigger().textContent).toContain('Motion graphics');
  expect(parameters()).toBe(requestedMode === 'motion' ? 'Parameter settings' : '16:9 · 15s · 30fps');
});

function mockWorkspaceWidth(width: () => number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('om-super-agent') ? width() : 0;
  });
  onTestFinished(() => writeStorage('local', 'motion.super-agent.viewer-ratio.v1', null));
}

it('displays active conversation, tool steps, approvals, and multi-tab Artifact Viewer with Preview/Code switching', async () => {
  mockWorkspaceWidth(() => 1681);
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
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
  await flush();

  expect(container.querySelector('.om-sa-stream > .om-sa-messages + .om-sa-composer-placement .om-sa-composer-editor')).toBeTruthy();

  // Artifact Viewer stays closed by default on initial load / refresh and opens manually
  expect(document.querySelector('.om-sa-viewer')).toBeNull();
  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle.closest('.om-sa-stream')).toBeNull();
  expect(viewerToggle.getAttribute('aria-pressed')).toBe('false');
  await act(async () => viewerToggle.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();
  }, { timeout: 5000 });

  const viewer = document.querySelector('.om-sa-viewer')!;
  const workspace = container.querySelector('.om-super-agent')!;
  expect(workspace.querySelector('.om-sa-viewer-toggle')).toBe(viewerToggle);
  expect(viewerToggle.getAttribute('aria-pressed')).toBe('true');
  expect(workspace.getAttribute('data-stage-viewer')).toBe('true');
  const iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain('/motion-api/design/raw/dproj-1/index.html');

  // Switch Design Project Artifact to Code view via the compact icon dropdown and verify CodeViewer renders index.html
  const viewModeBtn = viewer.querySelector('.om-sa-view-mode-trigger') as HTMLButtonElement;
  expect(viewModeBtn).toBeTruthy();
  await act(async () => viewModeBtn.click());
  await flush();
  const codeBtn = [...document.querySelectorAll('.om-sa-view-mode-popover button')].find(b => b.textContent?.trim() === 'Code') as HTMLButtonElement;
  expect(codeBtn).toBeTruthy();
  await act(async () => codeBtn.click());
  await flush();
  expect(viewer.textContent).toContain('<canvas id="game"></canvas>');

  // Click second artifact tab (Hero Backdrop image)
  const imgTab = [...viewer.querySelectorAll('[role="tab"]')].find(t => t.textContent?.includes('Hero Backdrop')) as HTMLButtonElement;
  await act(async () => imgTab.click());
  await flush();
  expect(viewer.querySelector('.om-sa-media-stage[data-kind="image"] img')?.getAttribute('src')).toContain('/motion-api/assets/asset-img-1');
  expect(workspace.getAttribute('data-stage-viewer')).toBe('true');

  // The opening tab controls the sidebar breakpoint, but both layouts use the same split.
  await act(async () => viewerToggle.click());
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  await act(async () => viewerToggle.click());
  await flush();
  expect(workspace.hasAttribute('data-stage-viewer')).toBe(false);
  const designTab = [...container.querySelectorAll<HTMLElement>('.om-sa-viewer [role="tab"]')]
    .find(tab => tab.textContent?.includes('Neon Arcade'))!;
  await act(async () => designTab.click());
  await flush();
  expect(workspace.hasAttribute('data-stage-viewer')).toBe(false);

  const separator = container.querySelector<HTMLElement>('.om-sa-resizer')!;
  await act(async () => {
    separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  const pane = container.querySelector<HTMLElement>('.om-sa-viewer-slot')!;
  const resizedWidth = pane.style.width;
  expect(resizedWidth).toBe('960px');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-new-tab-btn')!.click());
  expect(workspace.hasAttribute('data-stage-viewer')).toBe(false);
  expect(pane.style.width).toBe(resizedWidth);

  // Approve pending action
  const approveBtn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Approve') as HTMLButtonElement;
  expect(approveBtn).toBeTruthy();
  await act(async () => approveBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-approval')).toBeNull();
});

it('renders Super Agent inside the top navigation bar beside MCP and activates it on click', async () => {
  const onOpenPage = vi.fn();
  const noop = () => {};
  const chromeValue: any = {
    workspace: { status: 'ready', busy: false, error: '', errorSource: null, activeProjectId: 'p1', projects: [], open: noop, clearError: noop },
    switchingDisabled: false,
    saveState: '',
    registerEditor: noop,
    beforeViewChange: async () => {},
    openLibrary: noop,
    openConnections: noop,
    openModelSettings: noop,
    openProviderSettings: noop,
    openAccountSettings: noop,
    openSubscriptionSettings: noop,
    openHome: noop,
    openAssets: noop,
    assetsOpen: false,
    openSkills: noop,
    skillsOpen: false,
    toggleSidebar: noop,
    sidebarOpen: false,
    navigationCollapsed: false,
    projectNavigation: null,
    settingsOpen: false,
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <WorkspaceChromeContext.Provider value={chromeValue}>
          <AppSidebar
            onCollapse={noop}
            onNewTask={() => onOpenPage('agent')}
            onSelectChat={noop}
            activeChatId={null}
            onSkill={noop}
            settings={null}
            openSettings={noop}
            openAsset={noop}
            onCommunity={noop}
            onChooseStudio={noop}
            currentPage="agent"
            trackingPage="explore"
            onOpenPage={onOpenPage}
            onOpenAgentStart={noop}
            destination={null}
            specialty={null}
            motionActive={false}
            onNavigate={noop}
          />
        </WorkspaceChromeContext.Provider>
      </I18nProvider>,
    );
  });

  expect(document.querySelector('.om-mode-switcher')).toBeNull();
  const sidebar = document.querySelector('aside.om-app-sidebar')!;
  expect(sidebar).toBeTruthy();
  const newTaskBtn = sidebar.querySelector('button.om-app-sidebar-new-task') as HTMLButtonElement;
  expect(newTaskBtn).toBeTruthy();
  expect(newTaskBtn.getAttribute('aria-current')).toBe('page');

  await act(async () => newTaskBtn.click());
  expect(onOpenPage).toHaveBeenCalledWith('agent');
});

it('suspends active viewer iframes when inactive, uses throttled thumb previews in game showcase, and releases web tabs on close', async () => {
  const flush = () => act(async () => { await Promise.resolve(); });
  const webChat: SuperAgentChat = {
    ...sampleChat,
    artifacts: [
      ...sampleChat.artifacts,
      {
        id: 'web:example',
        kind: 'web',
        title: 'Example Web',
        url: 'https://example.com',
        createdAt: 1006,
        updatedAt: 1006,
      },
    ],
  };

  const baseFetch = globalThis.fetch as ReturnType<typeof vi.fn>;
  const deleteCalls: string[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'DELETE' && url.includes('/browser/')) {
      deleteCalls.push(url);
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ conversation: webChat }), { status: 200 });
    }
    return baseFetch(input, init);
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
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
  await flush();

  // Open Artifact Viewer manually, then verify active workspace renders the Design project iframe.
  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();
  }, { timeout: 5000 });

  // Deactivating SuperAgentWorkspace suspends the heavy viewer iframe while preserving tabs.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active={false}
          chatId={CHAT_ID}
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
  await flush();
  expect(document.querySelector('.om-sa-viewer iframe')).toBeNull();
  expect(document.querySelectorAll('.om-sa-viewer [role="tab"]').length).toBeGreaterThanOrEqual(2);

  // Returning to active restores the iframe cleanly and closing the web tab deletes its server session.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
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
  await flush();
  expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();

  const webTab = [...document.querySelectorAll('.om-sa-viewer-tab')].find(tab => tab.textContent?.includes('Example Web'));
  expect(webTab).toBeTruthy();
  const closeTabBtn = webTab!.querySelector<HTMLButtonElement>('.om-sa-viewer-tab-close')!;
  await act(async () => closeTabBtn.click());
  await flush();
  expect(deleteCalls.some(url => url.endsWith('/browser/web-example'))).toBe(true);

  // Opening a new conversation & clicking Interactive Prototype uses ScaledPreviewThumb (?thumb=1) instead of raw unthrottled iframes.
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return new Response(
        JSON.stringify({
          ...sampleResources,
          items: [
            {
              id: 'proto-landing',
              kind: 'design-template',
              title: 'Interactive Landing',
              subtitle: 'prototype',
              scenario: 'prototype',
              previewUrl: '/motion-api/design/catalog/templates/proto-landing/preview/index.html',
            },
          ],
        }),
        { status: 200 },
      );
    }
    return baseFetch(input, init);
  });

  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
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
    await flush();

    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="prototype"]')!.click());
    await flush();
    await flush();

    const thumb = document.querySelector('.om-sa-showcase-iframe-wrap .om-design-card-thumb');
    expect(thumb).toBeTruthy();
    expect(thumb!.querySelector('iframe')?.getAttribute('src')).toContain('?thumb=1');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('restores a user-adjusted split after reopening and remounting at a new width', async () => {
  let width = 1441;
  mockWorkspaceWidth(() => width);
  writeStorage('local', 'motion.super-agent.viewer-ratio.v1', 'invalid');
  const toggle = () => container.querySelector<HTMLButtonElement>('.om-sa-viewer-toggle')!;
  const viewer = () => container.querySelector<HTMLElement>('.om-sa-viewer-slot')!;
  const open = async () => {
    await renderNewConversation(CHAT_ID, vi.fn());
    if (!viewer()) await act(async () => toggle().click());
    await vi.waitFor(() => expect(viewer()).toBeTruthy());
  };

  await open();
  // The docked sidebar and divider leave 1200px for the two panes.
  expect(viewer().style.width).toBe('780px');
  const divider = container.querySelector<HTMLElement>('.om-sa-resizer')!;
  await act(async () => {
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(viewer().style.width).toBe('756px');
  await act(async () => toggle().click());
  await act(async () => toggle().click());
  expect(viewer().style.width).toBe('756px');

  await act(async () => root.render(null));
  width = 1681;
  await open();
  expect(viewer().style.width).toBe('907px');
});

it('reserves 400px for chat and 320px for the viewer when both fit', () => {
  expect(clampSuperAgentViewerWidth(950, 1280, 240)).toBe(639);
  expect(clampSuperAgentViewerWidth(560, 1280, 240)).toBe(560);
  expect(clampSuperAgentViewerWidth(200, 1280, 240)).toBe(320);
  expect(clampSuperAgentViewerWidth(Infinity, 1600, 0)).toBe(1199);
  expect(clampSuperAgentViewerWidth(900, 1000, 0)).toBe(599);
  expect(clampSuperAgentViewerWidth(500, 721, 0)).toBe(320);
});

it('sizes the stacked Artifact Viewer within the available height', () => {
  expect(stackedArtifactViewerHeight(701, null)).toEqual({ min: 160, max: 480, value: 364 });
  expect(stackedArtifactViewerHeight(701, 20).value).toBe(160);
  expect(stackedArtifactViewerHeight(701, 600).value).toBe(480);
  expect(stackedArtifactViewerHeight(406, 350)).toEqual({ min: 141, max: 185, value: 185 });
  expect(stackedArtifactViewerHeight(301, 210)).toEqual({ min: 105, max: 126, value: 126 });
  expect(stackedArtifactViewerHeight(0, 400)).toEqual({ min: 0, max: 0, value: 0 });
});

it('gives an embedded Motion editor more height while respecting the chat and manual resizing', () => {
  expect(stackedArtifactViewerHeight(701, null, true)).toEqual({ min: 160, max: 480, value: 480 });
  expect(stackedArtifactViewerHeight(681, null, true).value).toBe(460);
  expect(stackedArtifactViewerHeight(701, 300, true).value).toBe(300);
});

it('renders ExecutionTimeline live status, grouped Work Log with diffs/commands, deliverables, and enhanced SimpleMarkdown', async () => {
  const onCopyText = vi.fn();
  const onOpenArtifactId = vi.fn();
  const onOpenWebUrl = vi.fn();

  const timelineChat: SuperAgentChat = {
    id: CHAT_ID,
    title: 'Timeline Demo',
    engine: 'antigravity',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 5000,
    state: 'idle',
    lastTurnDurationMs: 3200,
    lastTurnUsage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    artifacts: [
      {
        id: 'design:d-99',
        kind: 'design-project',
        title: 'Landing Card',
        subtitle: 'prototype',
        projectId: 'd-99',
        createdAt: 2000,
        updatedAt: 4200,
      },
    ],
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Inspect and build card', createdAt: 1000 },
      { id: 'r1', role: 'reasoning', text: 'Planning file edits first', status: 'completed', durationMs: 850, createdAt: 1200 },
      {
        id: 't1',
        role: 'tool',
        text: 'Executed command',
        createdAt: 1500,
        toolEvent: {
          callId: 'c1',
          tool: 'run_command',
          label: 'Checked Node',
          status: 'completed',
          category: 'command',
          command: 'node -v',
          exitCode: 0,
          outputPreview: 'v26.11.1',
          durationMs: 120,
          startedAt: 1500,
          finishedAt: 1620,
        },
      },
      {
        id: 't2',
        role: 'tool',
        text: 'Edited styles.css',
        createdAt: 2000,
        toolEvent: {
          callId: 'c2',
          tool: 'Edit',
          label: 'Edited styles.css',
          status: 'completed',
          category: 'file_edit',
          fileOp: {
            action: 'edit',
            path: 'styles.css',
            addedLines: 2,
            removedLines: 1,
            diffPreview: '-color: red;\n+color: blue;\n+gap: 8px;',
          },
          durationMs: 90,
          startedAt: 2000,
          finishedAt: 2090,
        },
      },
      {
        id: 'a1',
        role: 'assistant',
        text: [
          '## Summary',
          '',
          '| Step | Status |',
          '| --- | --- |',
          '| Node | v26.11.1 |',
          '',
          '- [x] Updated `file:///tmp/styles.css`',
          '',
          'See [Example Docs](https://example.com/docs).',
        ].join('\n'),
        createdAt: 4200,
      },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={timelineChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onOpenWebUrl={onOpenWebUrl}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  expect(document.body.textContent).toContain('Worked for 3.2s · 3 steps');
  expect(document.body.textContent).toContain('Files changed (1)');
  expect(document.body.textContent).toContain('Antigravity · 3 steps · 3.2s · 150 tokens');
  expect(document.querySelector('.om-sa-md-table')).toBeTruthy();
  expect(document.querySelector('.om-sa-md-task')).toBeTruthy();

  // Completed turn auto-collapses the Work Log while showing FilesChangedCard below assistant summary
  expect(document.querySelector('.om-sa-work-items')).toBeNull();
  const assistantEl = document.querySelector('.om-sa-assistant-content')!;
  const filesChangedEl = document.querySelector('.om-sa-files-changed')!;
  expect(assistantEl.compareDocumentPosition(filesChangedEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(filesChangedEl.textContent).toContain('styles.css');
  expect(filesChangedEl.querySelector('.om-sa-diff-pre')).toBeNull();
  await act(async () => {
    filesChangedEl.querySelector<HTMLButtonElement>('.om-sa-file-row-trigger')!.click();
  });
  await flush();
  expect(filesChangedEl.querySelector('.om-sa-diff-pre')?.textContent).toContain('+gap: 8px;');

  // Expand Work Log and verify command + diff lines
  const workBtn = document.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
  await act(async () => workBtn.click());
  await flush();
  expect(document.body.textContent).toContain('Thought for 850ms');
  expect(document.body.textContent).toContain('Checked Node');
  expect(document.body.textContent).toContain('exit 0');

  // Deliverable card & guided actions & viewer link button & file chip
  const deliverableBtn = document.querySelector<HTMLButtonElement>('.om-sa-deliverable-main')!;
  await act(async () => deliverableBtn.click());
  expect(onOpenArtifactId).toHaveBeenCalledWith('design:d-99');
  const deliverableCard = document.querySelector('.om-sa-deliverable-card');
  expect(deliverableCard?.querySelector('.om-sa-deliverable-stage-wrap')).toBeTruthy();
  const deliverableActions = document.querySelector('.om-sa-deliverable-actions');
  expect(deliverableActions?.textContent).toContain('Open editor');
  const stageQuickActions = document.querySelector('.om-sa-deliverable-stage-quick-actions');
  expect(stageQuickActions?.textContent).toContain('Share');
  expect(stageQuickActions?.textContent).toContain('Export');

  const webLink = document.querySelector<HTMLAnchorElement>('a[href="https://example.com/docs"]')!;
  await act(async () => webLink.click());
  expect(onOpenWebUrl).toHaveBeenCalledWith('https://example.com/docs');

  const fileChip = document.querySelector<HTMLButtonElement>('.om-sa-file-chip')!;
  await act(async () => fileChip.click());
  expect(onCopyText).toHaveBeenCalledWith('/tmp/styles.css');

  // Verify live active state + plan rendering
  const liveChat: SuperAgentChat = {
    ...timelineChat,
    state: 'running',
    lastTurnDurationMs: undefined,
    turnActivity: {
      phase: 'tool',
      label: 'Running node -v',
      activeToolName: 'run_command',
      startedAt: Date.now() - 1500,
      updatedAt: Date.now(),
      plan: [
        { content: 'Check Node version', status: 'in_progress' },
        { content: 'Write report', status: 'pending' },
      ],
    },
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={liveChat}
          busy
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('[role="status"]')?.textContent).toContain('Running node -v');
  expect(document.querySelector('.om-sa-plan-card')?.textContent).toContain('Check Node version');
  // Live design-project artifact renders its live thumbnail preview card with Generating… indicator (OPEND-8507).
  expect(document.querySelector('.om-sa-deliverables .om-sa-deliverable-stage-live-badge')?.textContent).toContain('Generating');

  // Long user prompts stay collapsed until expanded.
  const longPromptChat: SuperAgentChat = {
    ...timelineChat,
    messages: [
      {
        id: 'u-long',
        role: 'user',
        text: Array.from({ length: 12 }, (_, i) => `Brief line ${i + 1}: detailed requirement specification for game loop.`).join('\n'),
        attachments: [{ kind: 'game-project', id: 'g-1', title: 'Make an original game in the spirit of Little Prince' }],
        createdAt: 1000,
      },
    ],
  };
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={longPromptChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const bubble = document.querySelector('.om-sa-user-bubble-collapsible')!;
  expect(bubble.hasAttribute('data-collapsed')).toBe(true);
  expect(bubble.textContent).toContain('Show full prompt');
  expect(bubble.textContent).toContain('12 lines');

  const promptDisclosure = bubble.querySelector<HTMLButtonElement>('.om-sa-user-bubble-toggle')!;
  await act(async () => {
    promptDisclosure.click();
  });
  await flush();
  expect(bubble.hasAttribute('data-expanded')).toBe(true);
  expect(promptDisclosure.textContent).toContain('Collapse');
  expect(bubble.querySelector('.om-sa-user-bubble-text')?.textContent).toContain('Brief line 12');

  await act(async () => {
    promptDisclosure.click();
  });
  await flush();
  expect(bubble.hasAttribute('data-collapsed')).toBe(true);

  // Direct SimpleMarkdown strikethrough + hr + bare link rendering
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SimpleMarkdown content={'~~old~~\n\n---\n\nVisit https://openmotion.example.com'} onCopyCode={onCopyText} />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('.om-sa-md-del')?.textContent).toBe('old');
  expect(document.querySelector('.om-sa-md-hr')).toBeTruthy();
  expect(document.querySelector<HTMLAnchorElement>('.om-sa-link')?.href).toBe('https://openmotion.example.com/');
});

it('opens clickable Markdown files and web links from Reasoning & Assistant in right Viewer without adding deliverable cards', async () => {
  clearSuperAgentCache();
  const MD_CHAT_ID = '88888888-8888-4888-8888-888888888888';
  const patchBodies: any[] = [];
  const fileReads: string[] = [];
  let currentChat: SuperAgentChat = {
    id: MD_CHAT_ID,
    title: 'Markdown Reference Thread',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    lastTurnDurationMs: 1200,
    artifacts: [],
    approvals: [],
    messages: [
      { id: 'u-md-1', role: 'user', text: 'Check docs', createdAt: 1000 },
      {
        id: 'r-md-1',
        role: 'reasoning',
        text: 'Inspecting [Design Guide](docs/guide.md), `README.md`, and [Docs](https://example.com/guide).',
        status: 'completed',
        durationMs: 420,
        createdAt: 1200,
      },
      {
        id: 'a-md-1',
        role: 'assistant',
        text: 'Reviewed [Design Guide](docs/guide.md) and [Docs](https://example.com/guide).',
        createdAt: 1900,
      },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [{
          id: currentChat.id,
          title: currentChat.title,
          engine: currentChat.engine,
          createdAt: 1000,
          updatedAt: currentChat.updatedAt,
          state: currentChat.state,
          artifactCount: currentChat.artifacts.length,
          messageCount: currentChat.messages.length,
        }],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${MD_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${MD_CHAT_ID}` && method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}'));
      patchBodies.push(body);
      if (body.addArtifact?.kind === 'web') {
        const webArt: SuperAgentArtifact = {
          id: 'web-ext-1',
          kind: 'web',
          title: body.addArtifact.url,
          url: body.addArtifact.url,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          presentedAt: Date.now(),
        };
        currentChat = { ...currentChat, artifacts: [...currentChat.artifacts, webArt], activeArtifactId: webArt.id };
      }
      return json({ conversation: currentChat });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/file-content`)) {
      const parsed = new URL(url, 'http://localhost');
      const reqPath = parsed.searchParams.get('path') || '';
      fileReads.push(reqPath);
      return json({
        path: reqPath,
        previewUrl: `${SUPER_AGENT_API}/file-content?${new URLSearchParams({ chatId: MD_CHAT_ID, rootKey: 'custom', path: reqPath, raw: '1' })}`,
        content: reqPath === 'packages/brand.md'
          ? '# Brandkit Doc\n\nNested markdown preview.\n'
          : '# Design Guide Heading\n\nDetailed markdown content with [Web Link](https://example.com/guide) and [Brandkit](../packages/brand.md).\n',
        binary: false,
        sizeBytes: 86,
        mimeType: 'text/markdown',
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={MD_CHAT_ID}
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
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-work-summary-btn')).toBeTruthy();
  }, { timeout: 5000 });

  // Expand Work Log & Reasoning row
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click());
  await flush();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-reasoning-trigger')!.click());
  await flush();

  const reasoningBody = container.querySelector('.om-sa-reasoning-body')!;
  expect(reasoningBody).toBeTruthy();
  const reasoningChips = [...reasoningBody.querySelectorAll<HTMLAnchorElement>('a[href*="/super-agent/file-content?"]')];
  expect(reasoningChips.map(c => c.textContent?.trim())).toEqual(['Design Guide', 'README.md']);
  expect(reasoningBody.querySelector<HTMLAnchorElement>('a[href="https://example.com/guide"]')?.className).toBe('om-sa-link');

  // Click [Design Guide] in reasoning -> opens formatted Markdown Preview in right Viewer without adding deliverable cards
  await act(async () => reasoningChips[0].click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-workspace-file-view .om-sa-markdown-doc')).toBeTruthy();
  }, { timeout: 5000 });
  expect(fileReads).toContain('docs/guide.md');
  expect(container.querySelector('.om-sa-markdown-doc h3')?.textContent).toBe('Design Guide Heading');
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();
  expect(patchBodies.some(b => Boolean(b.addArtifact))).toBe(false);

  // Switch between Code and Preview modes in WorkspaceFileArtifactView
  const codeBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-md-mode-btn')].find(b => b.textContent?.trim() === 'Code')!;
  expect(codeBtn).toBeTruthy();
  await act(async () => codeBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-workspace-file-view .om-sa-code-panel')).toBeTruthy();

  const previewBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-md-mode-btn')].find(b => b.textContent?.trim() === 'Preview')!;
  await act(async () => previewBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-workspace-file-view .om-sa-markdown-doc')).toBeTruthy();

  // Click relative Markdown link inside Viewer Preview -> resolves relative path and opens in new tab
  const nestedChip = container.querySelector<HTMLAnchorElement>('.om-sa-markdown-doc a[href*="/super-agent/file-content?"]');
  expect(nestedChip?.textContent?.trim()).toBe('Brandkit');
  expect(Object.fromEntries(new URL(nestedChip!.href).searchParams)).toEqual({ chatId: MD_CHAT_ID, path: 'packages/brand.md', rootKey: 'custom', raw: '1' });
  const activeTab = container.querySelector('.om-sa-viewer [role="tab"][aria-selected="true"]');
  for (const modifier of ['ctrlKey', 'metaKey']) {
    document.addEventListener('click', event => event.preventDefault(), { once: true });
    await act(async () => { nestedChip!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true })); });
    expect(container.querySelector('.om-sa-viewer [role="tab"][aria-selected="true"]')).toBe(activeTab);
    expect(container.querySelector('.om-sa-markdown-doc h3')?.textContent).toBe('Design Guide Heading');
    expect(fileReads).not.toContain('packages/brand.md');
  }
  await act(async () => nestedChip!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-markdown-doc h3')?.textContent).toBe('Brandkit Doc');
  }, { timeout: 5000 });
  expect(fileReads).toContain('packages/brand.md');
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();
  expect(patchBodies.some(b => Boolean(b.addArtifact))).toBe(false);

  // Click web Markdown link directly in Assistant message -> opens in right Viewer locally without mutating chat artifacts
  const assistantLink = container.querySelector<HTMLAnchorElement>('.om-sa-assistant-content a[href="https://example.com/guide"]')!;
  await act(async () => assistantLink.click());
  await flush();
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://example.com/guide');
  }, { timeout: 5000 });
  expect(patchBodies.some(b => Boolean(b.addArtifact))).toBe(false);
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();
});

it('enters the requested Coding mode and renders sidebar/header intent icons', async () => {
  const createdId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  let capturedTurnBody: Record<string, any> | null = null;

  const chatsList: SuperAgentChatSummary[] = [
    {
      id: CHAT_ID,
      title: 'Fix parser bug',
      intent: 'coding',
      engine: 'codex',
      state: 'running',
      artifactCount: 0,
      messageCount: 1,
      updatedAt: 4000,
      createdAt: 1000,
    },
    {
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      title: 'Landing Prototype',
      intent: 'website',
      engine: 'codex',
      state: 'idle',
      artifactCount: 1,
      messageCount: 2,
      updatedAt: 3000,
      createdAt: 1000,
    },
    summarizeSuperAgentChat({
      ...sampleChat,
      id: 'e02bd75e-6976-4c50-9324-a8d7cbe35f40',
      title: 'Mobile prototype',
      intent: 'website',
      state: 'idle',
      activeArtifactId: sampleChat.artifacts[0].id,
      artifacts: [{ ...sampleChat.artifacts[0], scenario: 'mobile-app' }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '2923b1ec-3847-4d43-889c-2c3af5dceb2d',
      title: 'Editable document',
      intent: 'website',
      state: 'waiting',
      artifacts: [{ ...sampleChat.artifacts[0], scenario: 'document' }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '9d71301a-2eb7-4bea-b87b-4d6c801f2552',
      title: 'Generated product video',
      intent: 'video',
      state: 'idle',
      messages: [],
      artifacts: [{ id: 'generated', kind: 'asset-video', title: 'Product clip', createdAt: 1000, updatedAt: 1000 }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '491ee881-b25c-4bf4-bcab-aa1b4e183a4c',
      title: 'Video model draft',
      intent: 'video',
      state: 'running',
      artifacts: [],
      messages: [{
        id: 'video-prompt',
        role: 'user',
        text: 'Show the product in motion',
        createdAt: 1000,
        contextTags: [{ kind: 'mode', label: 'Video', tone: 'video', icon: 'clapperboard-line' }],
      }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '51ac4baa-0d92-4f70-8ba4-0666af5fb3b5',
      title: 'Exported motion graphics',
      intent: 'video',
      state: 'idle',
      messages: [],
      artifacts: [{ id: 'export', kind: 'motion-export', title: 'Motion · MP4', createdAt: 1000, updatedAt: 1000 }],
    }),
    {
      id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      title: 'Promo Reel',
      intent: 'video',
      engine: 'codex',
      state: 'failed',
      artifactCount: 0,
      messageCount: 2,
      updatedAt: 2000,
      createdAt: 1000,
    },
    {
      id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
      title: 'Explain OAuth tokens',
      intent: 'chat',
      pinned: true,
      engine: 'codex',
      state: 'idle',
      artifactCount: 0,
      messageCount: 2,
      updatedAt: 1000,
      createdAt: 1000,
    },
  ];

  const codingChat: SuperAgentChat = {
    ...sampleChat,
    id: CHAT_ID,
    title: 'Fix parser bug',
    intent: 'coding',
    state: 'running',
    artifacts: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({
        agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: chatsList });
    }
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      return json({ conversation: { ...codingChat, id: createdId, state: 'idle', title: 'New conversation', messages: [] } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${createdId}/turn` && init?.method === 'POST') {
      capturedTurnBody = init.body ? JSON.parse(String(init.body)) : null;
      return json({
        conversation: {
          ...codingChat,
          id: createdId,
          title: 'Inspect package.json',
          intent: 'coding',
          workingDir: capturedTurnBody?.workingDir,
          messages: [{ id: 'u-1', role: 'user', text: capturedTurnBody?.text, createdAt: Date.now() }],
        },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) {
      return json({ conversation: codingChat });
    }
    return json({});
  }) as any;

  // Verify the Coding entry, pure coding workspace, and submit payload.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="coding"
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
  await flush();

  // Sidebar rows keep their intent icons and place status indicators according to the task state.
  expect(document.querySelector('.om-sa-chat-icon[data-intent="coding"][data-tone="coding"]')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status[data-state="running"] svg')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status[data-state="running"] .om-sa-chat-dot')).toBeNull();
  expect(document.querySelector('.om-sa-chat-icon[data-intent="website"][data-tone="agent"]')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status[data-state="completed"] .om-sa-chat-dot')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-icon[data-intent="video"][data-tone="video"]')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status-badge[data-state="failed"]')?.textContent).toBe('Stopped');
  expect(document.querySelector('.om-sa-chat-icon[data-intent="chat"][data-tone="neutral"]')).toBeTruthy();

  const iconForTask = (title: string) => [...container.querySelectorAll('.om-sa-chat-row-btn')]
    .find(row => row.querySelector('.om-sa-chat-title')?.textContent === title)
    ?.querySelector('.om-sa-chat-icon svg')?.getAttribute('data-odui-icon');
  expect(iconForTask('Landing Prototype')).toBe('layout-line');
  expect(iconForTask('Mobile prototype')).toBe('smartphone-line');
  expect(iconForTask('Editable document')).toBe('file-text-line');
  expect(document.querySelector('.om-sa-chat-status-badge[data-state="waiting"]')?.textContent).toBe('Approval needed');
  expect(iconForTask('Promo Reel')).toBe('movie-line');
  expect(iconForTask('Generated product video')).toBe('clapperboard-line');
  expect(iconForTask('Video model draft')).toBe('clapperboard-line');
  expect(iconForTask('Exported motion graphics')).toBe('movie-line');

  expect(document.body.textContent).toContain('Code, debug & ship');
  expect(document.querySelector('.om-sa-showcase-panel')).toBeNull();
  expect(document.body.textContent).toContain('Workspace folder');
  expect(document.body.textContent).toContain('General coding');
  expect(document.querySelector('.om-sa-stream-title')).toBeNull();

  // Set working folder via popover
  const folderBtn = [...document.querySelectorAll('.om-sa-composer-top-pill')].find(
    el => el.textContent?.includes('Workspace folder'),
  ) as HTMLButtonElement;
  await act(async () => folderBtn.click());
  await flush();
  const folderInput = document.querySelector<HTMLInputElement>('.om-sa-mode-url-input')!;
  await act(async () => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    proto.call(folderInput, '/tmp/my-repo');
    folderInput.dispatchEvent(new Event('input', { bubbles: true }));
    folderInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const applyBtn = [...document.querySelectorAll('.om-sa-popover-pill')].find(
    el => el.textContent === 'Apply',
  ) as HTMLButtonElement;
  await act(async () => applyBtn.click());
  await flush();

  // Submit prompt and verify clean coding turn payload (no [Mode: ...] noise)
  await typeInComposer(getComposerEditor(), 'Inspect package.json');
  await flush();
  const sendBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  await act(async () => sendBtn.click());
  await flush();

  expect(capturedTurnBody).toBeTruthy();
  expect(capturedTurnBody?.mode).toBe('coding');
  expect(capturedTurnBody?.workingDir).toBe('/tmp/my-repo');
  expect(capturedTurnBody?.text).toBe('Inspect package.json');

  // 2. Active coding chat renders coding intent icon in header
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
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
  await flush();
  expect(document.querySelector('.om-sa-stream-title-icon[data-tone="coding"]')).toBeTruthy();
});

it('dispatches existing-chat handoffs only to the matching loaded conversation', async () => {
  clearSuperAgentCache();
  const chat: SuperAgentChat = {
    ...sampleChat, title: 'Publishable game', intent: 'game', state: 'running', approvals: [],
    engine: 'pilot', runtimeId: 'service:pilot', threadId: 'established-session',
    artifacts: [], activeArtifactId: undefined,
  };
  const otherChat: SuperAgentChat = {
    ...chat, id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', title: 'Another conversation', state: 'idle',
  };
  const chatPath = `${SUPER_AGENT_API}/chats`;
  const onChatIdChange = vi.fn();
  const postToChat = vi.fn();
  let finishTurn!: () => void;
  const turnInFlight = new Promise<void>(resolve => { finishTurn = resolve; });
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith(chatPath) && init?.method === 'POST') {
      postToChat(url, JSON.parse(String(init.body)));
      if (url === `${chatPath}/${CHAT_ID}/turn`) await turnInFlight;
      return Response.json({ conversation: chat });
    }
    if (url === `${chatPath}/${CHAT_ID}`) return Response.json({ conversation: chat });
    if (url === `${chatPath}/${otherChat.id}`) return Response.json({ conversation: otherChat });
    return fallbackFetch(input, init);
  };

  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} onChatIdChange={onChatIdChange}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  const title = () => container.querySelector('.om-sa-stream-title')?.textContent;
  const instructions = 'Start with Step 1 · Get a Mini Game AppID.';
  const handoff = (prompt: string) => act(async () => queueSuperAgentHandoff({
    existingChatId: CHAT_ID, newChat: false, autoSend: true, mode: 'game', prompt, hiddenInstructions: instructions,
  }));

  await render(CHAT_ID);
  await vi.waitFor(() => expect(title()).toBe(chat.title));
  await handoff('Publish the game to Douyin');
  expect(postToChat).toHaveBeenCalledExactlyOnceWith(`${chatPath}/${CHAT_ID}/turn`, expect.objectContaining({
    text: 'Publish the game to Douyin', hiddenInstructions: instructions, mode: 'game', followUpBehavior: 'queue',
  }));
  expect(postToChat.mock.calls[0][1]).not.toHaveProperty('model');

  await handoff('Follow-up queued before navigating');
  await render(otherChat.id);
  await vi.waitFor(() => expect(title()).toBe(otherChat.title));
  await act(async () => finishTurn());
  await flush();
  expect(title()).toBe(otherChat.title);

  await render(null);
  await handoff('Handoff with no conversation');
  await flush();
  expect(postToChat).toHaveBeenCalledTimes(1);
  expect(onChatIdChange).not.toHaveBeenCalled();
});

/** Shared harness for a pending auto-send handoff whose chat creation resolves after a scope switch. */
function setUpPendingAutoSendHandoffCreate() {
  const otherChat: SuperAgentChat = {
    ...sampleChat,
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    title: 'Conversation opened while creating',
    intent: 'game',
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };
  const handoffChat: SuperAgentChat = {
    ...sampleChat,
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    title: 'Handoff conversation',
    intent: 'game',
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };
  const chatPath = `${SUPER_AGENT_API}/chats`;
  const onChatIdChange = vi.fn();
  const turns: Record<string, any>[] = [];
  let createStarted = false;
  let settleCreate!: (value: Response) => void;
  let failCreate!: (reason?: unknown) => void;
  const createResponse = new Promise<Response>((resolve, reject) => {
    settleCreate = resolve;
    failCreate = reject;
  });
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/agent-runtimes')) {
      const agent = { id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] };
      return Response.json({
        runtimes: [{ id: 'pilot', kind: 'cloud', status: 'online', name: 'Cloud', agents: [agent], runnableAgentIds: ['codex'] }],
      });
    }
    if (url === chatPath && init?.method === 'POST') {
      createStarted = true;
      return createResponse;
    }
    if (url === `${chatPath}/${handoffChat.id}/turn` && init?.method === 'POST') {
      turns.push(JSON.parse(String(init.body)));
      return Response.json({ conversation: { ...handoffChat, state: 'running' } });
    }
    if (url === `${chatPath}/${otherChat.id}`) return Response.json({ conversation: otherChat });
    return fallbackFetch(input, init);
  };
  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} onChatIdChange={onChatIdChange}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  return {
    otherChat,
    handoffChat,
    onChatIdChange,
    turns,
    render,
    title: () => container.querySelector('.om-sa-stream-title')?.textContent,
    createStarted: () => createStarted,
    settleCreate: (value: Response) => settleCreate(value),
    failCreate: (reason?: unknown) => failCreate(reason ?? new Error('Super Agent service unavailable')),
  };
}

const pendingAutoSendArtifact = {
  id: 'handoff-artifact',
  kind: 'game-project' as const,
  projectId: 'handoff-game',
  title: 'Handoff game',
  url: '/motion-api/games/handoff-game/play/index.html',
};

it('leaves a chat created by a pending auto-send handoff unrouted when the user opens another conversation first (OPEND-6676)', async () => {
  clearSuperAgentCache();
  const harness = setUpPendingAutoSendHandoffCreate();

  await harness.render(null);
  await act(async () => queueSuperAgentHandoff({
    autoSend: true, mode: 'game', prompt: 'Build the handoff game', initialArtifact: pendingAutoSendArtifact,
  }));
  await vi.waitFor(() => expect(harness.createStarted()).toBe(true));

  // The user opens another conversation while the handoff chat is still being created.
  await harness.render(harness.otherChat.id);
  await vi.waitFor(() => expect(harness.title()).toBe(harness.otherChat.title));

  await act(async () => { harness.settleCreate(Response.json({ conversation: harness.handoffChat })); });
  await flush();
  await flush();

  // A create that resolves after the switch must not pull the user into the created chat.
  expect(harness.title()).toBe(harness.otherChat.title);
  expect(harness.onChatIdChange).not.toHaveBeenCalled();
  // The requested turn still runs in the created chat; only the UI routing is withheld.
  expect(harness.turns.map(turn => turn.text)).toEqual(['Build the handoff game']);
});

it('does not restore a failed auto-send handoff draft into the conversation opened while it was pending (OPEND-6676)', async () => {
  clearSuperAgentCache();
  const harness = setUpPendingAutoSendHandoffCreate();

  await harness.render(null);
  await act(async () => queueSuperAgentHandoff({
    autoSend: true,
    mode: 'game',
    prompt: 'Build the handoff game from the brief',
    attachments: [{
      kind: 'file', id: 'att-handoff', title: 'handoff-brief.md',
      filePath: 'handoff-brief.md', mimeType: 'text/markdown', sizeBytes: 12,
    }],
    initialArtifact: pendingAutoSendArtifact,
  }));
  await vi.waitFor(() => expect(harness.createStarted()).toBe(true));

  await harness.render(harness.otherChat.id);
  await vi.waitFor(() => expect(harness.title()).toBe(harness.otherChat.title));

  await act(async () => { harness.failCreate(new Error('Super Agent service unavailable')); });
  await flush();
  await flush();

  // The stale failure must not inject the old handoff prompt, attachments or error into the new chat.
  expect(harness.title()).toBe(harness.otherChat.title);
  expect(getComposerEditor(container).textContent?.trim() ?? '').toBe('');
  expect(container.textContent).not.toContain('handoff-brief.md');
  expect(container.textContent).not.toContain('Build the handoff game from the brief');
  expect(container.textContent).not.toContain('Super Agent service unavailable');
  expect(harness.onChatIdChange).not.toHaveBeenCalled();
});

it('binds a standalone publish session to the conversation holding the game and routes TapTap back to it', async () => {
  clearSuperAgentCache();
  resetGamePublishStore();
  const gameArtifact: SuperAgentArtifact = {
    id: 'taptap-game-artifact', kind: 'game-project', projectId: 'taptap-game',
    title: 'Mahjong', url: '/motion-api/games/taptap-game/play/index.html', createdAt: 1000, updatedAt: 1000,
  };
  const chat: SuperAgentChat = {
    ...sampleChat, title: 'Mahjong conversation', intent: 'game', state: 'idle', approvals: [],
    artifacts: [gameArtifact], activeArtifactId: gameArtifact.id,
  };
  const chatPath = `${SUPER_AGENT_API}/chats`;
  const onChatIdChange = vi.fn();
  const postToChat = vi.fn();
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith(chatPath) && init?.method === 'POST') {
      postToChat(url, JSON.parse(String(init.body)));
      return Response.json({ conversation: chat });
    }
    if (url === `${chatPath}/${CHAT_ID}`) return Response.json({ conversation: chat });
    return fallbackFetch(input, init);
  };
  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} onChatIdChange={onChatIdChange}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  const title = () => container.querySelector('.om-sa-stream-title')?.textContent;
  const openPanel = () => gamePublishActions.open({ artifactId: gameArtifact.id, chatId: null, gameId: 'taptap-game', gameTitle: 'Mahjong', artifact: gameArtifact });

  // Opened from a standalone preview: no conversation yet.
  openPanel();
  // The conversation that holds the game binds the session.
  await render(CHAT_ID);
  await vi.waitFor(() => expect(title()).toBe(chat.title));
  expect(gamePublishSessionFor(gameArtifact.id)?.chatId).toBe(CHAT_ID);

  // Back in the game library, the panel reopens without a conversation and keeps the binding.
  await render(null);
  openPanel();
  expect(gamePublishSessionFor(gameArtifact.id)?.chatId).toBe(CHAT_ID);

  // Choosing TapTap and confirming goes back to that conversation instead of starting another one.
  await act(async () => gamePublishActions.choose(gameArtifact.id, 'taptap'));
  await act(async () => gamePublishActions.confirmAgentHandoff(gameArtifact.id));
  expect(onChatIdChange).toHaveBeenCalledWith(CHAT_ID);
  expect(postToChat).not.toHaveBeenCalledWith(chatPath, expect.anything());
  await render(CHAT_ID);
  await vi.waitFor(() => expect(postToChat).toHaveBeenCalledWith(`${chatPath}/${CHAT_ID}/turn`, expect.objectContaining({
    text: 'Publish “Mahjong” to TapTap', mode: 'game',
  })));
  expect(postToChat).toHaveBeenCalledTimes(1);
});

async function openDouyinPublishPanel(lookup: 'linked' | 'empty' | 'failed', lookupDelay?: Promise<void>) {
  clearSuperAgentCache();
  resetGamePublishStore();
  (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'CN';
  const game: GameCard = {
    id: `douyin-publish-${lookup}`, title: 'Sling Castle', description: '',
    source: 'mine', status: 'ready', genre: 'casual', style: null, setting: null,
    multiplayer: false, maxPlayers: 1, cover: null,
    playUrl: `/motion-api/games/douyin-publish-${lookup}/play/index.html`,
    plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false,
    remixOf: null, controls: '', createdAt: '2026-01-01', updatedAt: '2026-01-01',
  };
  const linkedArtifact: SuperAgentChat['artifacts'][number] = {
    id: 'linked-game-artifact', kind: 'game-project', projectId: game.id,
    title: game.title, url: game.playUrl, createdAt: 1000, updatedAt: 1000,
  };
  const linkedChat: SuperAgentChat = {
    ...sampleChat, id: '377c349c-4da5-4bed-9d4d-4ea488d44d2f', title: 'Original Sling Castle conversation',
    intent: 'game', state: 'idle', messages: [], approvals: [], artifacts: [linkedArtifact], activeArtifactId: linkedArtifact.id,
  };
  const onChatIdChange = vi.fn();
  const lookupChat = vi.fn();
  const loadLinkedChat = vi.fn();
  const postToChat = vi.fn();
  const baseFetch = globalThis.fetch;
  const chatPath = `${SUPER_AGENT_API}/chats`;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/cloud-api/games') return Response.json({ games: [game] });
    if (url === `/motion-api/games/${game.id}` || url === `/cloud-api/games/${game.id}`) return Response.json({ id: game.id });
    if (url.startsWith(`/motion-api/games/${game.id}/export`) || url.startsWith(`/cloud-api/games/${game.id}/export`)) return new Response('', { status: 404 });
    if (url === `/motion-api/games/${game.id}/files` || url === `/cloud-api/games/${game.id}/files`) return Response.json({ files: [{ path: 'index.html' }] });
    if (url === `/motion-api/games/${game.id}/play/index.html` || url === `/cloud-api/games/${game.id}/play/index.html`) return new Response('<!DOCTYPE html><html><head><title>Sling Castle</title></head><body></body></html>', { headers: { 'content-type': 'text/html' } });
    if (url === '/motion-api/settings/account') return Response.json({ state: 'signed-out' });
    if (url.startsWith(chatPath) && init?.method === 'POST') {
      postToChat(url, JSON.parse(String(init.body)));
      return Response.json({ conversation: linkedChat });
    }
    if (url === `${chatPath}?gameId=${game.id}`) {
      lookupChat();
      await lookupDelay;
      if (lookup === 'failed') return Response.json({ error: 'Lookup service unavailable' }, { status: 503 });
      return Response.json({ conversations: lookup === 'linked' ? [summarizeSuperAgentChat(linkedChat)] : [] });
    }
    if (url === `${chatPath}/${linkedChat.id}`) {
      loadLinkedChat();
      return Response.json({ conversation: linkedChat });
    }
    return baseFetch(input, init);
  };

  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} requestedMode="game" requestedGameId={chatId ? null : game.id}
        onChatIdChange={onChatIdChange} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
        onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  const panel = () => container.querySelector('aside[aria-label="Publish panel"]');
  await render(null);
  const publish = () => container.querySelector<HTMLButtonElement>('.om-sa-publish-trigger');
  await vi.waitFor(() => expect(publish()).toBeTruthy());
  await act(async () => publish()!.click());
  const douyin = panel()!.querySelector<HTMLElement>('[role="radio"][aria-label="Douyin Mini Game"]');
  expect(douyin).toBeTruthy();
  await act(async () => douyin!.click());

  return { render, panel, chatPath, linkedChat, onChatIdChange, lookupChat, loadLinkedChat, postToChat };
}

async function renderCloudModelPicker(storedModel: string | undefined, options: {
  failRead?: boolean;
  chat?: SuperAgentChat;
  onTurn?: (body: unknown) => void;
  gameMode?: boolean;
  runtimesAfterChat?: boolean;
  preview?: () => boolean;
  extraModel?: { id: string; label: string };
} = {}) {
  const shell = Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' });
  document.head.append(shell);
  onTestFinished(() => shell.remove());
  clearSuperAgentCache();
  const agent = (preview = options.preview?.()) => ({
    id: 'pilot', label: 'Pilot', installed: true, auth: 'signed-in',
    models: [{ id: 'provider/a', label: 'Model A', default: true }, { id: 'provider/b', label: 'Model B' },
      ...(preview ? [] : [{ id: 'provider/c', label: 'Model C' }]), ...(options.extraModel ? [options.extraModel] : [])],
    previewModels: preview ? [{ provider: 'provider', id: 'c', label: 'Model C', minPlan: 'pro' }] : [],
  });
  const saved = vi.fn();
  let preferenceReads = 0;
  const { promise: chatLoaded, resolve: chatServed } = Promise.withResolvers<void>();
  const fallback = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.split('?')[0] === '/cloud-api/games') return Response.json({ games: [], counts: {}, total: 0, nextOffset: null });
    if (url.startsWith('/cloud-api/settings/agents')) return Response.json({ agents: [agent()] });
    // Optionally answer the runtime directory only after the routed chat has been applied.
    if (url.startsWith('/cloud-api/agent-runtimes') && options.runtimesAfterChat) {
      await chatLoaded;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (url.startsWith('/cloud-api/agent-runtimes')) return Response.json({
      deploymentMode: 'cloud', localDirectAvailable: false, defaultRuntimeId: 'service:pilot',
      runtimes: [{ id: 'service:pilot', kind: 'remote-service', name: 'Cloud', status: 'online', runnableAgentIds: ['pilot'],
        agents: [agent()] }],
    });
    if (url === `${SUPER_AGENT_API}/preferences`) {
      if (init?.method === 'PATCH') {
        saved(JSON.parse(String(init.body)));
        return Response.json({ preferences: { autoMultimodalGeneration: true, ...JSON.parse(String(init.body)) } });
      }
      preferenceReads += 1;
      if (options.failRead) return Response.json({ error: 'unavailable' }, { status: 503 });
      return Response.json({ preferences: { autoMultimodalGeneration: true, ...(storedModel ? { cloudModel: storedModel } : {}) } });
    }
    if (options.chat && options.onTurn && url === `${SUPER_AGENT_API}/chats/${options.chat.id}/turn`) {
      const body = JSON.parse(String(init?.body));
      options.onTurn(body);
      return Response.json({ conversation: { ...options.chat, model: body.model, threadId: 'started' } });
    }
    if (options.chat && url === `${SUPER_AGENT_API}/chats/${options.chat.id}`) {
      chatServed();
      return Response.json({ conversation: options.chat });
    }
    if (url === '/motion-api/settings/account') return Response.json({ state: 'signed-out' });
    return fallback(input, init);
  };
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <SuperAgentWorkspace active chatId={options.chat?.id ?? null} {...(options.gameMode === false ? {} : { requestedMode: 'game' as const })}
      onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
      onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
  </I18nProvider>));
  const triggerName = () => container.querySelector('.om-sa-model-trigger-name')?.textContent;
  return { saved, triggerName, preferenceReads: () => preferenceReads };
}

it('finds a locked chat model and keeps the selected model and unsent draft when opening the upgrade gate', async () => {
  const modelPickerMenu = await import('../motion/ModelPickerMenu');
  const openPricingSpy = vi.spyOn(modelPickerMenu, 'openModelPickerPricing').mockReturnValue('https://console.example.invalid');
  const { closeMonetizationGate, getMonetizationGateSnapshot } = await import('../motion/monetization/monetizationGateBus');
  onTestFinished(closeMonetizationGate);
  const { saved, triggerName } = await renderCloudModelPicker('provider/b', { preview: () => true });
  await vi.waitFor(() => expect(triggerName()).toBe('Model B'));
  await typeInComposer(getComposerEditor(container), 'Keep this draft');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
  const search = document.querySelector<HTMLInputElement>('.om-sa-model-search input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'mOdEl C');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const rows = document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row [role="option"]');
  expect(rows).toHaveLength(1);
  expect(rows[0].closest('[data-locked]')?.textContent).toContain('Model C');
  await act(async () => rows[0].click());
  expect(getMonetizationGateSnapshot()).toBeNull();
  expect(openPricingSpy).toHaveBeenCalledWith(expect.objectContaining({ recommendedPlan: 'pro', studioId: 'game' }));
  expect(triggerName()).toBe('Model B');
  expect(saved).not.toHaveBeenCalled();
  expect(getComposerEditor(container).textContent).toContain('Keep this draft');
});

it.each(['focus', 'visibilitychange'])('updates the open cloud picker on %s and saves the newly unlocked pick', async event => {
  let preview = true;
  const { saved, triggerName } = await renderCloudModelPicker('provider/b', { preview: () => preview });
  await vi.waitFor(() => expect(triggerName()).toBe('Model B'));
  const open = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
  await open();
  await vi.waitFor(() => expect(document.querySelector('[data-locked] strong')?.textContent).toBe('Model C'));
  preview = false;
  await act(async () => { (event === 'focus' ? window : document).dispatchEvent(new Event(event)); });
  const matches = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row [role="option"]')].filter(el => el.textContent?.includes('Model C'));
  await vi.waitFor(() => expect(matches().map(el => el.closest('[data-locked]'))).toEqual([null]));
  expect(saved).not.toHaveBeenCalled();
  await act(async () => matches()[0].click());
  await vi.waitFor(() => expect(saved).toHaveBeenCalledExactlyOnceWith({ cloudModel: 'provider/c' }));
  expect(triggerName()).toBe('Model C');
});

it('falls back to the Pilot default when the remembered cloud model is no longer listed', async () => {
  const { saved, triggerName } = await renderCloudModelPicker('provider/retired');
  await vi.waitFor(() => expect(triggerName()).toBe('Model A'));
  expect(saved).not.toHaveBeenCalled();
});

it('uses the Pilot default when the cloud model preference cannot be read', async () => {
  const { triggerName } = await renderCloudModelPicker(undefined, { failRead: true });
  await vi.waitFor(() => expect(triggerName()).toBe('Model A'));
});

it('starts a new cloud conversation on the last pick instead of the model of the chat just viewed', async () => {
  const chat: SuperAgentChat = { ...sampleChat, runtimeId: 'service:pilot', engine: 'pilot', model: 'provider/c',
    threadId: 'thread-viewed', state: 'idle', approvals: [], artifacts: [] };
  const { saved, triggerName } = await renderCloudModelPicker('provider/b', { chat });
  await vi.waitFor(() => expect(triggerName()).toBe('Model C'));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-new-chat-btn')!.click());
  await vi.waitFor(() => expect(triggerName()).toBe('Model B'));
  expect(saved).not.toHaveBeenCalled();
});

it.each([
  ['the chat arrives before the runtime list', 'idle'],
  ['the open chat is still running', 'running'],
] as const)('starts a new cloud conversation on the last pick when %s', async (_case, state) => {
  const chat: SuperAgentChat = { ...sampleChat, runtimeId: 'service:pilot', engine: 'pilot', model: 'provider/c',
    threadId: 'thread-viewed', state, approvals: [], artifacts: [] };
  const { saved, triggerName, preferenceReads } = await renderCloudModelPicker('provider/b', { chat, runtimesAfterChat: true });
  await vi.waitFor(() => expect(triggerName()).toBe('Model C'));
  // The remembered pick is read while the chat is open, before New conversation needs it.
  await vi.waitFor(() => expect(preferenceReads()).toBe(1));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-new-chat-btn')!.click());
  await vi.waitFor(() => expect(triggerName()).toBe('Model B'));
  expect(saved).not.toHaveBeenCalled();
});

it('follows the Pilot default even when deepseek-v4.1-flash-1214 is also listed and sends default on first turn', async () => {
  const chat: SuperAgentChat = { ...sampleChat, runtimeId: 'service:pilot', engine: 'pilot', model: 'provider/a',
    state: 'idle', messages: [], approvals: [], artifacts: [], activeArtifactId: undefined };
  const turns = vi.fn();
  const extraModel = { id: 'deepseek/deepseek-v4.1-flash-1214', label: 'deepseek-v4.1-flash-1214' };
  const { triggerName, saved } = await renderCloudModelPicker(undefined, { chat, extraModel, onTurn: turns, gameMode: false });
  await vi.waitFor(() => expect(triggerName()).toBe('Model A'));
  await typeInComposer(getComposerEditor(), 'Make a game.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  await vi.waitFor(() => expect(turns).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: 'default' })));
  expect(saved).not.toHaveBeenCalled();
});

it('keeps the remembered cloud model in a draft and sends it as chosen', async () => {
  const chat: SuperAgentChat = { ...sampleChat, runtimeId: 'service:pilot', engine: 'pilot', model: 'provider/a',
    state: 'idle', messages: [], approvals: [], artifacts: [], activeArtifactId: undefined };
  const turns = vi.fn();
  const { triggerName } = await renderCloudModelPicker('provider/b', { chat, onTurn: turns, gameMode: false });
  await vi.waitFor(() => expect(triggerName()).toBe('Model B'));
  await typeInComposer(getComposerEditor(), 'Make a game.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  await vi.waitFor(() => expect(turns).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: 'provider/b' })));
});

it.each(['composer', 'existing-chat handoff'])('refreshes the draft model and sends the current Pilot default via %s', async entry => {
  clearSuperAgentCache();
  let model = { id: 'deepseek/deepseek-v4-flash', label: 'DeepSeek v4 Flash', default: true };
  const chat = { ...sampleChat, engine: 'pilot', runtimeId: 'service:pilot', model: model.id, state: 'idle',
    artifacts: [], messages: [], approvals: [], activeArtifactId: undefined };
  const turns = vi.fn();
  const fallback = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const agent = { id: 'pilot', label: 'Cloud', installed: true, auth: 'signed-in', models: [model] };
    if (url.startsWith('/cloud-api/settings/agents')) return Response.json({ agents: [agent] });
    if (url.startsWith('/cloud-api/agent-runtimes')) return Response.json({
      deploymentMode: 'cloud', localDirectAvailable: false, defaultRuntimeId: 'service:pilot',
      runtimes: [{ id: 'service:pilot', kind: 'remote-service', name: 'Cloud', status: 'online', agents: [agent], runnableAgentIds: ['pilot'] }],
    });
    if (url === SUPER_AGENT_API + '/chats/' + chat.id + '/turn') {
      turns(JSON.parse(String(init?.body)));
      return Response.json({ conversation: { ...chat, model: model.id, threadId: 'started' } });
    }
    if (url === SUPER_AGENT_API + '/chats/' + chat.id) return Response.json({ conversation: chat });
    return fallback(input, init);
  };
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <SuperAgentWorkspace active chatId={chat.id} onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()}
      onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
  </I18nProvider>));
  const picker = () => container.querySelector('.om-sa-composer .om-sa-model-trigger')?.textContent;
  await vi.waitFor(() => expect(picker()).toContain(model.label));
  model = { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek v4.1 Flash', default: true };
  await act(async () => { window.dispatchEvent(new Event('motion:runtimes-changed')); });
  await vi.waitFor(() => expect(picker()).toContain(model.label));
  if (entry === 'composer') {
    await typeInComposer(getComposerEditor(), 'Make a game.');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  } else {
    await act(async () => queueSuperAgentHandoff({
      existingChatId: chat.id, autoSend: true, newChat: false, mode: 'game', prompt: 'Publish my game.',
    }));
  }
  const expectedRoute = entry === 'composer' ? { runtimeId: 'service:pilot' } : { followUpBehavior: 'queue' };
  await vi.waitFor(() => expect(turns).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...expectedRoute, model: 'default' })));
});

it('keeps the standalone TapTap preview and manual downloads with the new cloud conversation', async () => {
  (globalThis as { __OM_IP_COUNTRY__?: string }).__OM_IP_COUNTRY__ = 'CN';
  const shell = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' }));
  setCloudAuthHint('authenticated');
  onTestFinished(() => { shell.remove(); setCloudAuthHint(null); });
  resetGamePublishStore();
  clearSuperAgentCache();
  const game = {
    id: 'cloud-taptap', title: 'Sky Runner', genre: 'casual', source: 'mine', status: 'ready',
    orientation: 'landscape', cover: null, updatedAt: 'delivery-time',
    playUrl: '/motion-api/games/cloud-taptap/play/index.html?revision=17',
  };
  const model = { id: 'provider/game', label: 'Game', default: true };
  const agent = { id: 'pilot', label: 'Pilot', installed: true, auth: 'signed-in', models: [model] };
  const chatPath = SUPER_AGENT_API + '/chats';
  const chat: SuperAgentChat = { ...sampleChat, id: 'taptap-new', title: game.title, intent: 'game',
    state: 'idle', artifacts: [], messages: [], approvals: [] };
  const creates = vi.fn();
  const turns = vi.fn();
  const fallback = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith('/cloud-api/games?')) return Response.json({ games: [game], counts: { mine: 1 }, total: 1, nextOffset: null });
    if (url === '/cloud-api/games') return Response.json({ games: [game] });
    if (url === '/cloud-api/games/cloud-taptap/card?details=play') return Response.json(game);
    if (url.includes('/preview-url?revision=17')) return Response.json({ revision: '17', url: '/motion-api/games/cloud-taptap/play/~t/pinned/index.html?rev=17' });
    if (url.startsWith('/cloud-api/settings/agents')) return Response.json({ agents: [agent] });
    if (url.startsWith('/cloud-api/agent-runtimes')) return Response.json({
      deploymentMode: 'cloud', localDirectAvailable: false, defaultRuntimeId: 'service:pilot',
      runtimes: [{ id: 'service:pilot', kind: 'remote-service', name: 'Cloud', status: 'online', agents: [agent], runnableAgentIds: ['pilot'] }],
    });
    if (url === '/motion-api/settings/account') return Response.json({ state: 'signed-out' });
    if (url === chatPath && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      creates(body);
      chat.artifacts = [body.initialArtifact];
      chat.activeArtifactId = body.initialArtifact.id;
      // The first message starts in the same request (OPEND-6641).
      if (body.turn) turns(body.turn);
      return Response.json({ conversation: chat, ...(body.turn ? { turnStarted: true } : {}) });
    }
    if (url === chatPath + '/' + chat.id + '/turn') {
      turns(JSON.parse(String(init?.body)));
      return Response.json({ conversation: chat });
    }
    if (url === chatPath + '/' + chat.id) return Response.json({ conversation: chat });
    return fallback(input, init);
  };
  const changeChat = vi.fn();
  const render = (id: string | null) => act(async () => root.render(<I18nProvider initialLocale="en">
    <SuperAgentWorkspace active chatId={id} requestedMode="game" requestedGameId={id ? null : game.id}
      onChatIdChange={changeChat} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
      onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
  </I18nProvider>));
  await render(null);
  const publish = () => container.querySelector<HTMLButtonElement>('.om-sa-publish-trigger');
  await vi.waitFor(() => expect(publish()).toBeTruthy());
  await act(async () => publish()!.click());
  await act(async () => container.querySelector<HTMLElement>('[role="radio"][aria-label="TapTap"]')!.click());
  await vi.waitFor(() => expect(turns).toHaveBeenCalledOnce());
  expect(creates).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    title: game.title, runtimeId: 'service:pilot', initialArtifact: expect.objectContaining({
      id: 'game:cloud-taptap', projectId: game.id, url: game.playUrl, title: game.title, revision: game.updatedAt,
    }),
  }));
  expect(turns.mock.calls[0][0].attachments).toEqual([{ id: game.id, title: game.title, kind: 'game-project', publishTarget: 'taptap', versionId: '17' }]);
  expect(changeChat).toHaveBeenCalledWith(chat.id, true);
  await render(chat.id);
  const panel = container.querySelector('aside[aria-label="Publish panel"]');
  expect(panel?.textContent).toContain('Download H5 package');
  expect(container.querySelector('iframe[src*="/play/~t/pinned/"]')).toBeTruthy();
  expect(panel?.textContent).toContain('Download store art');
  expect(gamePublishSessionFor('game:cloud-taptap')).toMatchObject({ chatId: chat.id, revision: '17', open: true });
  const platforms = [...panel!.querySelectorAll('button')].find(button => button.textContent?.includes('Platforms'));
  await act(async () => platforms!.click());
  await act(async () => panel!.querySelector<HTMLElement>('[role="radio"][aria-label="TapTap"]')!.click());
  await vi.waitFor(() => expect(turns).toHaveBeenCalledTimes(2));
  expect(creates).toHaveBeenCalledOnce();
  expect(turns.mock.calls[1][0]).toMatchObject({ followUpBehavior: 'queue', attachments: turns.mock.calls[0][0].attachments });
});

it('completes Douyin Mini Game publishing directly inside the right-hand panel without switching chats or posting turns', async () => {
  const { panel, onChatIdChange, lookupChat, loadLinkedChat, postToChat } = await openDouyinPublishPanel('linked');
  expect(lookupChat).not.toHaveBeenCalled();
  expect(loadLinkedChat).not.toHaveBeenCalled();
  expect(onChatIdChange).not.toHaveBeenCalled();
  expect(postToChat).not.toHaveBeenCalled();
  expect(panel()?.querySelector('h2')?.textContent).toBe('Douyin Mini Game');
  expect(panel()?.textContent).toContain('Configure Douyin ad unit IDs');
  const buildBtn = [...panel()!.querySelectorAll('button')].find(button => button.textContent === 'Build package');
  expect(buildBtn).toBeTruthy();
  await act(async () => buildBtn!.click());
  expect(panel()?.textContent).toContain('Download the Douyin Mini Game package');
  expect(postToChat).not.toHaveBeenCalled();
});

it('auto-sends queued game handoffs from Game Studio, renders gamepad-line icon, and views/codes game artifacts', async () => {
  const GAME_CHAT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const GAME_ID = 'game-star-99';
  let createBody: any = null;
  let turnBody: any = null;
  const onOpenGameStudio = vi.fn();

  const gameChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Neon wave dodger',
    intent: 'game',
    engine: 'codex',
    model: 'gpt-5',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [
      { id: 'm1', role: 'user', text: 'Build Neon wave dodger', createdAt: 1001 },
      { id: 'm2', role: 'assistant', text: 'Ready to play in the Artifact Viewer.', createdAt: 1002 },
    ],
    artifacts: [
      {
        id: `game:${GAME_ID}`,
        kind: 'game-project',
        title: 'Star Dodge',
        subtitle: 'shooter · Game Studio',
        projectId: GAME_ID,
        scenario: 'portrait',
        revision: 'rev-game-1',
        url: `/motion-api/games/${GAME_ID}/play/index.html`,
        createdAt: 1002,
        updatedAt: 1002,
      },
    ],
    activeArtifactId: `game:${GAME_ID}`,
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({
        agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] }],
      });
    }
    if (url.startsWith('/cloud-api/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        runtimes: [
          {
            id: 'local-direct',
            kind: 'local-direct',
            name: 'This computer',
            status: 'online',
            agents: [
              { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] },
            ],
            runnableAgentIds: ['codex'],
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({
        conversations: [
          {
            id: GAME_CHAT_ID,
            title: 'Star Dodge',
            intent: 'game',
            engine: 'codex',
            state: 'idle',
            artifactCount: 1,
            messageCount: 2,
            createdAt: 1000,
            updatedAt: 2000,
          },
        ],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      createBody = init.body ? JSON.parse(String(init.body)) : {};
      return json({
        conversation: { ...gameChat, messages: [], artifacts: [], activeArtifactId: undefined },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/turn` && init?.method === 'POST') {
      turnBody = init.body ? JSON.parse(String(init.body)) : {};
      return json({ conversation: gameChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) {
      return json({ conversation: gameChat });
    }
    if (url === `/cloud-api/games/${GAME_ID}/files`) {
      return json({
        files: [
          { path: 'vendor/three-helper.js', bytes: 128 },
          { path: 'design/plan.md', bytes: 48 },
          { path: 'logic.js', bytes: 32 },
          { path: 'index.html', bytes: 64 },
        ],
      });
    }
    if (url.startsWith(`/motion-api/games/${GAME_ID}/play/index.html`)) {
      return new Response('<!doctype html><canvas id="dodge"></canvas>', { status: 200 });
    }
    if (url.startsWith(`/motion-api/games/${GAME_ID}/play/logic.js`)) {
      return new Response('console.log("star dodge");', { status: 200 });
    }
    return json({});
  }) as any;

  queueSuperAgentHandoff(buildSuperAgentHandoff(
    {
      kind: 'game-project',
      id: GAME_ID,
      title: 'Neon wave dodger',
      subtitle: 'shooter · Single player',
      genre: 'shooter',
    },
    {
      prompt: 'Brief: Neon wave dodger',
      autoSend: true,
      newChat: true,
    },
  ));

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenGameStudio={onOpenGameStudio}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // Auto-dispatched queued game handoff with game intent & attachment
  expect(createBody?.intent).toBe('game');
  expect(turnBody?.mode).toBe('game');
  expect(turnBody?.attachments?.[0]?.id).toBe(GAME_ID);

  // The sidebar identifies game conversations; the header title is an icon-free rename button.
  const sidebarIconSvg = document.querySelector('.om-sa-chat-icon[data-intent="game"] svg');
  expect(sidebarIconSvg?.getAttribute('data-odui-icon')).toBe('gamepad-line');
  const headerTitle = container.querySelector<HTMLButtonElement>('.om-sa-stream-title')!;
  expect(headerTitle.querySelector('svg')).toBeNull();
  expect(headerTitle.title).toBe('Rename conversation');
  await act(async () => headerTitle.click());
  const titleInput = container.querySelector<HTMLInputElement>('.om-sa-head-rename input')!;
  expect(titleInput.value).toBe(headerTitle.textContent);
  expect(titleInput.parentElement?.querySelector('svg')).toBeNull();
  await act(async () => titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(container.querySelector('.om-sa-stream-title')).toBeTruthy();
  expect(container.querySelector('.om-sa-stream-head .om-sa-model-trigger')).toBeNull();
  expect(container.querySelector('.om-sa-stream-head .om-app-agent-header-sep')).toBeNull();
  expect(container.querySelector('.om-sa-composer .om-sa-model-trigger')).toBeTruthy();
  expect(container.querySelector('.om-sa-center-slot button[aria-label="Artifact Viewer"]')).toBeTruthy();

  // Viewer opens game iframe in portrait viewport & supports Code inspection + Open in Game Studio
  const viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  // Share belongs in the active tab toolbar (emphasized), never in the outer browser window tab strip
  expect(viewer.querySelector('.om-sa-viewer-tabs-bar .om-web-publish-trigger')).toBeNull();
  const toolbarShareBtn = viewer.querySelector('.om-sa-viewer-toolbar .om-sa-share-trigger');
  expect(toolbarShareBtn).toBeTruthy();
  expect(toolbarShareBtn?.querySelector('.om-web-publish-trigger-label')?.textContent).toBe('Share');
  expect(toolbarShareBtn?.querySelector('svg')).toBeNull();
  expect(toolbarShareBtn?.hasAttribute('title')).toBe(false);
  // User's own game does not clutter the toolbar with an Attach to Chat button
  expect(viewer.querySelector('.om-sa-viewer-toolbar .om-sa-game-use-btn')).toBeNull();
  // Non-web game tab omits disabled Back/Forward browser history arrows
  expect(viewer.querySelector('.om-sa-nav-btns button[aria-label="Back"]')).toBeNull();
  expect(viewer.querySelector('.om-sa-nav-btns button[aria-label="Forward"]')).toBeNull();
  expect(viewer.querySelector('.om-sa-game-studio-views button[aria-label="Reload"]')).toBeTruthy();
  const stage = viewer.querySelector('.om-sa-iframe-stage');
  expect(stage?.getAttribute('data-viewport')).toBe('mobile');
  const iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain(`/motion-api/games/${GAME_ID}/play/index.html`);

  const menuBtn = viewer.querySelector('button[aria-label="Browser options"]') as HTMLButtonElement;
  expect(menuBtn).toBeTruthy();
  const annotateButton = viewer.querySelector('.om-sa-viewer-toolbar button[aria-label="Annotate"]');
  expect(annotateButton?.textContent).toBe('');
  expect(annotateButton?.querySelector('svg')?.getAttribute('data-odui-icon')).toBe('pen-nib-line');
  expect(viewer.querySelector('.om-sa-viewer-toolbar button[aria-label="Capture screenshot to chat"]')).toBeNull();
  await act(async () => menuBtn.click());
  await flush();
  const previewMenu = document.querySelector('.om-sa-browser-menu');
  expect(previewMenu?.textContent).toContain('Console & errors');
  expect(previewMenu?.textContent).not.toContain('Capture screenshot to chat');
  // The user's own games no longer offer an Attach entry in the browser menu.
  expect(previewMenu?.textContent).not.toContain('Attach');
  await act(async () => menuBtn.click());
  await flush();

  // Responsive viewport dropdown switches Game preview viewports without adding a secondary bar
  const deviceBtn = viewer.querySelector('button[aria-label="Viewport presets"]') as HTMLButtonElement;
  expect(deviceBtn).toBeTruthy();
  await act(async () => deviceBtn.click());
  await flush();
  expect(viewer.querySelector('.om-sa-device-bar')).toBeNull();
  const deviceMenu = document.querySelector('.om-sa-device-menu');
  expect(deviceMenu).toBeTruthy();
  const desktopPresetBtn = [...deviceMenu!.querySelectorAll('button')].find(b => b.textContent?.includes('Desktop')) as HTMLButtonElement;
  expect(desktopPresetBtn).toBeTruthy();
  await act(async () => desktopPresetBtn.click());
  await flush();
  expect(stage?.getAttribute('data-viewport')).toBe('desktop');
  expect(document.querySelector('.om-sa-device-menu')).toBeNull();

  // Game Studio keeps the Code view in the single-row header.
  expect(viewer.querySelector('.om-sa-viewer-tabs-bar')).toBeNull();
  const codeTabBtn = viewer.querySelector('.om-sa-game-studio-tabs [role="tab"][data-tab-id="code"]') as HTMLButtonElement;
  expect(codeTabBtn).toBeTruthy();
  await act(async () => codeTabBtn.click());
  await vi.waitFor(async () => {
    await flush();
    expect(viewer.textContent).toContain('<canvas id="dodge"></canvas>');
  }, { timeout: 5000 });
  expect(viewer.textContent).toContain('index.html');
  expect(viewer.querySelector('.om-sa-code-sidebar')).toBeTruthy();
  expect(viewer.querySelector('button[aria-label="Copy"]')).toBeTruthy();
  // vendor/ folder is collapsed by default while design/ is expanded
  const folders = [...viewer.querySelectorAll('details.om-sa-code-folder')] as HTMLDetailsElement[];
  const designFolder = folders.find(el => el.textContent?.includes('design'));
  const vendorFolder = folders.find(el => el.textContent?.includes('vendor'));
  expect(designFolder?.hasAttribute('open')).toBe(true);
  expect(vendorFolder?.hasAttribute('open')).toBe(false);

  await act(async () => menuBtn.click());
  await flush();
  const openStudioBtn = [...document.querySelectorAll('.om-sa-browser-menu button')].find(b => b.textContent?.includes('Open in Game Studio')) as HTMLButtonElement;
  expect(openStudioBtn).toBeTruthy();
  await act(async () => openStudioBtn.click());
  expect(onOpenGameStudio).toHaveBeenCalledWith(GAME_ID);
});

async function renderTrialWithSavedGame() {
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  onTestFinished(() => vi.unstubAllGlobals());
  clearSuperAgentCache();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const baseFetch = globalThis.fetch;
  // A game-mode chat without messages keeps the template gallery on screen while an Agent chat is active,
  // so playing a template goes through the chat artifact persistence path.
  let currentChat: SuperAgentChat = {
    ...sampleChat, title: 'Trial play chat', intent: 'game', state: 'idle', approvals: [],
    messages: [], artifacts: [], activeArtifactId: undefined,
  };
  const patchBodies: Array<Record<string, any>> = [];
  const pendingPatches: Array<() => void> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}'));
      patchBodies.push(body);
      // Hold the response so the player can close the trial while the persistence is still running.
      return new Promise<Response>(resolve => {
        pendingPatches.push(() => {
          const added = body.addArtifact as Partial<SuperAgentArtifact>;
          const artifact: SuperAgentArtifact = {
            id: String(added.id),
            kind: 'game-project',
            title: added.title ?? '',
            subtitle: added.subtitle,
            ...(added.projectId ? { projectId: added.projectId } : {}),
            scenario: added.scenario,
            revision: added.revision,
            url: added.url,
            createdAt: 3000 + patchBodies.length,
            updatedAt: 3000 + patchBodies.length,
            presentedAt: 3000 + patchBodies.length,
          };
          currentChat = {
            ...currentChat,
            artifacts: [...currentChat.artifacts.filter(item => item.id !== artifact.id), artifact],
            activeArtifactId: artifact.id,
            updatedAt: 3000 + patchBodies.length,
          };
          resolve(json({ conversation: currentChat }));
        });
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) return json({ conversation: currentChat });
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={CHAT_ID} requestedMode="game" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerPane = () => container.querySelector('.om-sa-viewer-slot');
  const gameFrame = (title: string) => viewerPane()?.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`);
  // Game Studio mode lists trial tabs in its switcher popover, which portals outside the workspace root.
  const openTabSwitcher = async () => {
    await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('.om-sa-game-target-trigger')!.click());
    await flush();
    expect(document.querySelector('.om-sa-game-switcher-popover')).toBeTruthy();
  };
  const switchTabTitles = () => [...document.querySelectorAll('.om-sa-game-tab-text strong')].map(tab => tab.textContent);
  const activeTabLabel = () => viewerPane()?.querySelector('.om-sa-game-target-label')?.textContent;
  const closeTabSwitcher = async () => {
    await act(async () => document.body.click());
    await flush();
  };
  const closeSwitcherTab = async (title: string) => {
    const row = [...document.querySelectorAll('.om-sa-game-tab-row')]
      .find(item => item.querySelector('.om-sa-game-tab-text strong')?.textContent === title)!;
    expect(row).toBeTruthy();
    await act(async () => row.querySelector<HTMLButtonElement>('.om-sa-game-tab-close')!.click());
    await flush();
  };
  const playTemplate = async (gameId: string, query: string) => {
    const search = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    const cover = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile[data-game-preview-id="${gameId}"] .om-sa-game-tile-cover`)!;
    expect(cover).toBeTruthy();
    await act(async () => cover.click());
    await flush();
  };
  const settlePersistence = async () => {
    expect(pendingPatches).toHaveLength(1);
    const settle = pendingPatches.shift()!;
    await act(async () => { settle(); await Promise.resolve(); });
    await flush();
  };

  // A plain play keeps its tab and viewer once the persistence lands.
  await playTemplate('gate-legion', 'Gate Legion');
  await vi.waitFor(() => expect(gameFrame('Gate Legion')).toBeTruthy(), { timeout: 5000 });
  expect(viewerPane()).toBeTruthy();
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion']);
  await closeTabSwitcher();
  expect(patchBodies.map(body => body.addArtifact?.id)).toEqual(['game:gate-legion']);
  await settlePersistence();
  expect(viewerPane()).toBeTruthy();
  expect(gameFrame('Gate Legion')).toBeTruthy();

  return {
    viewerPane, gameFrame, playTemplate, settlePersistence, openTabSwitcher, closeTabSwitcher,
    switchTabTitles, activeTabLabel, closeSwitcherTab, getChat: () => currentChat,
  };
}

it('keeps a trial tab closed when its save finishes and lets the player reopen it', { timeout: 15_000 }, async () => {
  const {
    viewerPane, gameFrame, playTemplate, settlePersistence, openTabSwitcher, closeTabSwitcher,
    switchTabTitles, activeTabLabel, closeSwitcherTab, getChat,
  } = await renderTrialWithSavedGame();
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion', 'Sky Runner']);
  await closeSwitcherTab('Sky Runner');
  expect(activeTabLabel()).toBe('Gate Legion');

  // The resolving snapshot set the artifact active: it must not re-add that tab or take the viewer.
  await settlePersistence();
  expect(activeTabLabel()).toBe('Gate Legion');
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion']);
  await closeTabSwitcher();
  // The artifact itself is still persisted, so the conversation keeps it available.
  expect(getChat().artifacts.map(item => item.id)).toEqual(['game:gate-legion', 'game:sky-runner']);
  expect(getChat().activeArtifactId).toBe('game:sky-runner');

  // Playing that game by hand again reopens it and stays open after its persistence lands.
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion', 'Sky Runner']);
  await closeTabSwitcher();
  await settlePersistence();
  expect(viewerPane()).toBeTruthy();
  expect(activeTabLabel()).toBe('Sky Runner');
  expect(gameFrame('Sky Runner')).toBeTruthy();
});

async function renderTwoSavedTrials() {
  const trial = await renderTrialWithSavedGame();
  await trial.playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(trial.gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await trial.settlePersistence();
  expect(trial.activeTabLabel()).toBe('Sky Runner');
  return trial;
}

it('keeps a replayed trial tab closed when the save marks the game active again', { timeout: 15_000 }, async () => {
  const {
    viewerPane, gameFrame, playTemplate, settlePersistence, openTabSwitcher, closeTabSwitcher,
    switchTabTitles, activeTabLabel, closeSwitcherTab, getChat,
  } = await renderTwoSavedTrials();
  await playTemplate('gate-legion', 'Gate Legion');
  await vi.waitFor(() => expect(gameFrame('Gate Legion')).toBeTruthy(), { timeout: 5000 });
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion', 'Sky Runner']);
  await closeSwitcherTab('Gate Legion');
  expect(activeTabLabel()).toBe('Sky Runner');
  await settlePersistence();
  expect(viewerPane()).toBeTruthy();
  expect(activeTabLabel()).toBe('Sky Runner');
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Sky Runner']);
  await closeTabSwitcher();
  expect(gameFrame('Sky Runner')).toBeTruthy();
  // The replayed game stays in the conversation; only its presentation was dismissed.
  expect([...getChat().artifacts.map(item => item.id)].sort()).toEqual(['game:gate-legion', 'game:sky-runner']);
});

it('keeps the viewer closed when a replay or a new trial finishes saving', { timeout: 15_000 }, async () => {
  const { viewerPane, gameFrame, playTemplate, settlePersistence, getChat } = await renderTwoSavedTrials();
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('[aria-label="Close viewer"]')!.click());
  await flush();
  expect(viewerPane()).toBeNull();
  await settlePersistence();
  expect(viewerPane()).toBeNull();

  // Closing the whole viewer during another trial's persistence keeps it closed too.
  await playTemplate('lane-turret', 'Lane Turret');
  await vi.waitFor(() => expect(gameFrame('Lane Turret')).toBeTruthy(), { timeout: 5000 });
  await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('[aria-label="Close viewer"]')!.click());
  await flush();
  expect(viewerPane()).toBeNull();
  await settlePersistence();
  expect(viewerPane()).toBeNull();
  expect(getChat().artifacts.map(item => item.id)).toEqual(['game:gate-legion', 'game:sky-runner', 'game:lane-turret']);
});

it('keeps the game the player chose when an older trial PATCH resolves or fails after a feed switch or a replay', async () => {
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  onTestFinished(() => vi.unstubAllGlobals());
  clearSuperAgentCache();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const baseFetch = globalThis.fetch;
  // A game-mode chat without messages keeps the template gallery on screen while an Agent chat is active,
  // so playing a template goes through the chat artifact persistence path.
  let currentChat: SuperAgentChat = {
    ...sampleChat, title: 'Trial play chat', intent: 'game', state: 'idle', approvals: [],
    messages: [], artifacts: [], activeArtifactId: undefined,
  };
  let patchCount = 0;
  // Each held PATCH can settle on demand so the tests control which response lands first.
  const held: Array<{ id: string; setUpdatedAt: number; resolve: () => void; fail: () => void }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}'));
      const added = body.addArtifact as Partial<SuperAgentArtifact>;
      const artifactId = String(added.id);
      const updatedAt = 4000 + (patchCount += 1);
      return new Promise<Response>(resolve => {
        held.push({
          id: artifactId,
          setUpdatedAt: updatedAt,
          resolve: () => {
            const artifact: SuperAgentArtifact = {
              id: artifactId,
              kind: 'game-project',
              title: added.title ?? '',
              subtitle: added.subtitle,
              ...(added.projectId ? { projectId: added.projectId } : {}),
              scenario: added.scenario,
              revision: added.revision,
              url: added.url,
              createdAt: updatedAt,
              updatedAt,
              presentedAt: updatedAt,
            };
            currentChat = {
              ...currentChat,
              artifacts: [...currentChat.artifacts.filter(item => item.id !== artifact.id), artifact],
              activeArtifactId: artifact.id,
              updatedAt,
            };
            resolve(json({ conversation: currentChat }));
          },
          fail: () => resolve(json({ error: 'Trial persistence failed' }, 500)),
        });
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) return json({ conversation: currentChat });
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={CHAT_ID} requestedMode="game" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerPane = () => container.querySelector('.om-sa-viewer-slot');
  const feedStageGameId = () => container.querySelector('[data-game-feed-stage]')?.getAttribute('data-game-id');
  const activeTabLabel = () => viewerPane()?.querySelector('.om-sa-game-target-label')?.textContent;
  const openTabSwitcher = async () => {
    await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('.om-sa-game-target-trigger')!.click());
    await flush();
    expect(document.querySelector('.om-sa-game-switcher-popover')).toBeTruthy();
  };
  const switchTabTitles = () => [...document.querySelectorAll('.om-sa-game-tab-text strong')].map(tab => tab.textContent);
  const closeTabSwitcher = async () => {
    await act(async () => document.body.click());
    await flush();
  };
  const playTemplate = async (gameId: string, query: string) => {
    const search = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    const cover = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile[data-game-preview-id="${gameId}"] .om-sa-game-tile-cover`)!;
    expect(cover).toBeTruthy();
    await act(async () => cover.click());
    await flush();
  };
  const nextFeedGame = async () => {
    const next = viewerPane()!.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Next game"]')!;
    expect(next).toBeTruthy();
    await act(async () => next.click());
    await flush();
  };
  const takeHeldPatch = () => {
    expect(held.length).toBeGreaterThan(0);
    return held.shift()!;
  };
  const settle = async (entry: { resolve: () => void; fail: () => void }, outcome: 'resolve' | 'fail') => {
    await act(async () => { entry[outcome](); await Promise.resolve(); });
    await flush();
  };

  // 1. Play a leaderboard/template game, then press Next game before its persistence lands. The resolving
  //    snapshot still sets that artifact active, so it must merge into the chat without taking the viewer back.
  await playTemplate('gate-legion', 'Gate Legion');
  await vi.waitFor(() => expect(feedStageGameId()).toBe('gate-legion'), { timeout: 5000 });
  const gateLegionPatch = takeHeldPatch();
  expect(gateLegionPatch.id).toBe('game:gate-legion');
  await nextFeedGame();
  const switchedGameId = feedStageGameId();
  expect(switchedGameId).toBeTruthy();
  expect(switchedGameId).not.toBe('gate-legion');
  const switchedTabLabel = activeTabLabel();
  await settle(gateLegionPatch, 'resolve');
  // The feed game the player chose stays on screen and keeps the tab.
  expect(feedStageGameId()).toBe(switchedGameId);
  expect(activeTabLabel()).toBe(switchedTabLabel);
  expect(viewerPane()).toBeTruthy();
  // The artifact is persisted in the conversation; only its presentation was superseded.
  expect(currentChat.artifacts.map(item => item.id)).toContain('game:gate-legion');
  await openTabSwitcher();
  expect(switchTabTitles()).not.toContain('Gate Legion');
  await closeTabSwitcher();

  // 2. Replay the same game before the first PATCH resolves, then fail the older one. Its rollback must not
  //    delete the preview entry and tab the newer attempt still owns.
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(feedStageGameId()).toBe('sky-runner'), { timeout: 5000 });
  const olderSkyRunnerPatch = takeHeldPatch();
  expect(olderSkyRunnerPatch.id).toBe('game:sky-runner');
  await playTemplate('sky-runner', 'Sky Runner');
  const newerSkyRunnerPatch = takeHeldPatch();
  expect(newerSkyRunnerPatch.id).toBe('game:sky-runner');
  await settle(olderSkyRunnerPatch, 'fail');
  expect(activeTabLabel()).toBe('Sky Runner');
  expect(feedStageGameId()).toBe('sky-runner');
  expect(viewerPane()).toBeTruthy();
  await openTabSwitcher();
  expect(switchTabTitles()).toContain('Sky Runner');
  await closeTabSwitcher();
  await settle(newerSkyRunnerPatch, 'resolve');
  expect(activeTabLabel()).toBe('Sky Runner');
  expect(feedStageGameId()).toBe('sky-runner');

  // 3. A stale failure for a game the player already left behind must not disturb the current feed game,
  //    and must not resurrect the tab that the feed switch replaced.
  await playTemplate('lane-turret', 'Lane Turret');
  await vi.waitFor(() => expect(feedStageGameId()).toBe('lane-turret'), { timeout: 5000 });
  const laneTurretPatch = takeHeldPatch();
  expect(laneTurretPatch.id).toBe('game:lane-turret');
  await nextFeedGame();
  const afterSwitchGameId = feedStageGameId();
  expect(afterSwitchGameId).toBeTruthy();
  expect(afterSwitchGameId).not.toBe('lane-turret');
  const afterSwitchTabLabel = activeTabLabel();
  await settle(laneTurretPatch, 'fail');
  expect(feedStageGameId()).toBe(afterSwitchGameId);
  expect(activeTabLabel()).toBe(afterSwitchTabLabel);
  expect(viewerPane()).toBeTruthy();
  await openTabSwitcher();
  expect(switchTabTitles()).not.toContain('Lane Turret');
  await closeTabSwitcher();
  expect(held).toHaveLength(0);
});

it('supports web preview device toolbar, browser options menu, and visual element annotation into composer', async () => {
  const WEB_CHAT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const webChat: SuperAgentChat = {
    id: WEB_CHAT_ID,
    title: 'Local Vite Preview',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'coding',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [],
    artifacts: [
      {
        id: 'web-local-1',
        kind: 'web',
        title: 'localhost:5173',
        subtitle: 'Local dev server',
        url: 'http://localhost:5173/',
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    activeArtifactId: 'web-local-1',
    approvals: [],
  };

  let lastTurnBody: any = null;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
          },
        ],
      });
    }
    if (url.includes('/settings/runtimes')) return json({ runtimes: [] });
    if (url.includes(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [{ ...webChat }] });
    if (url === `${SUPER_AGENT_API}/chats/${WEB_CHAT_ID}`) return json({ conversation: webChat });
    if (url === `${SUPER_AGENT_API}/chats/${WEB_CHAT_ID}/annotations` && init?.method === 'POST') {
      return json({
        id: 'shot-1',
        screenshotUrl: `/cloud-api/super-agent/chats/${WEB_CHAT_ID}/annotations/shot-1.png`,
        screenshotPath: '/tmp/shot-1.png',
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${WEB_CHAT_ID}/turn` && init?.method === 'POST') {
      lastTurnBody = init.body ? JSON.parse(String(init.body)) : null;
      return json({ conversation: webChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={WEB_CHAT_ID}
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
  await flush();
  await flush();

  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  for (let i = 0; i < 30 && !document.querySelector('.om-sa-viewer'); i++) {
    await flush();
  }

  const viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  for (let i = 0; i < 20 && !viewer.querySelector('[data-testid="mock-web-browser"]'); i++) {
    await flush();
  }
  expect(viewer.querySelector('[data-testid="mock-web-browser"]')).toBeTruthy();

  // Live WebBrowser title updates the tab title and Web tabs avoid duplicating External Link in toolbar
  await vi.waitFor(async () => {
    await flush();
    expect(viewer.querySelector('.om-sa-viewer-tab-btn')?.textContent).toContain('Local App');
  }, { timeout: 3000 });
  expect(viewer.querySelector('.om-sa-context-actions a[aria-label="Open in external browser"]')).toBeNull();

  // Open Viewport presets dropdown and switch to Mobile preset
  const deviceBtn = viewer.querySelector('button[aria-label="Viewport presets"]') as HTMLButtonElement;
  expect(deviceBtn).toBeTruthy();
  await act(async () => deviceBtn.click());
  await flush();
  expect(viewer.querySelector('.om-sa-device-bar')).toBeNull();
  const mobilePreset = [...document.querySelectorAll('.om-sa-device-menu-item')].find(b => b.textContent?.includes('Mobile')) as HTMLButtonElement;
  expect(mobilePreset).toBeTruthy();
  await act(async () => mobilePreset.click());
  await flush();
  expect(viewer.querySelector('.om-sa-web-stage-main')?.getAttribute('data-framed')).toBe('true');
  // Re-open dropdown to verify active mobile dimensions and Rotate viewport option
  await act(async () => deviceBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-device-menu')?.textContent).toContain('390 × 844');
  expect(document.querySelector('.om-sa-device-menu')?.textContent).toContain('Rotate viewport');
  await act(async () => deviceBtn.click());
  await flush();

  // Open Browser options menu and inspect items (including Open in new window)
  const menuBtn = viewer.querySelector('button[aria-label="Browser options"]') as HTMLButtonElement;
  expect(menuBtn).toBeTruthy();
  await act(async () => menuBtn.click());
  await flush();
  const menu = document.querySelector('.om-sa-browser-menu')!;
  expect(menu).toBeTruthy();
  expect(menu.parentElement?.matches('[data-menu-panel].motion-positioned-menu')).toBe(true);
  expect(menu.matches('[data-menu-panel]')).toBe(false);
  expect(menu.textContent).toContain('Hard reload');
  expect(menu.textContent).toContain('Appearance');
  expect(menu.textContent).toContain('Clear cookies');
  expect(menu.textContent).toContain('Clear cache');
  expect(menu.textContent).toContain('Open external');
  await act(async () => menuBtn.click());
  await flush();

  // Activate annotation overlay
  const annotBtn = viewer.querySelector('button[aria-label="Annotate elements, regions, and drawings"]') as HTMLButtonElement;
  expect(annotBtn).toBeTruthy();
  await act(async () => annotBtn.click());
  await flush();

  const overlay = viewer.querySelector('.om-sa-annot-layer')!;
  expect(overlay).toBeTruthy();
  expect(overlay.textContent).toContain('Select');
  expect(overlay.textContent).toContain('Region');
  expect(overlay.textContent).toContain('Draw');
  expect(overlay.textContent).toContain('Erase');

  // Mock layout geometry for element picking on the overlay
  const img = viewer.querySelector('[data-testid="mock-web-browser"] img') as HTMLElement;
  const layerEl = overlay as HTMLElement;
  img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  layerEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });

  const backdrop = overlay.querySelector('.om-sa-annot-backdrop') as HTMLElement;
  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 60, clientY: 60 }));
    backdrop.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 60, clientY: 60 }));
  });
  await flush();
  await flush();

  const noteInput = viewer.querySelector('.om-sa-annot-input') as HTMLInputElement;
  expect(noteInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(noteInput, 'Make button rounded');
    noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    noteInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const attachBtn = viewer.querySelector('.om-sa-annot-attach-btn') as HTMLButtonElement;
  expect(attachBtn).toBeTruthy();
  await act(async () => attachBtn.click());
  await flush();
  await flush();

  // Verify annotation chip attached in composer, click opens preview Popover, and send button enabled without textarea text
  const chip = document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]');
  expect(chip).toBeTruthy();
  expect(chip?.textContent).toContain('Make button rounded');

  const chipTrigger = chip!.querySelector('.om-sa-chip-main') as HTMLButtonElement;
  expect(chipTrigger).toBeTruthy();
  await act(async () => chipTrigger.click());
  await flush();
  const previewPopover = document.querySelector('.om-sa-annot-preview-popover');
  expect(previewPopover).toBeTruthy();
  expect(previewPopover?.querySelector('img.om-sa-annot-preview-img')).toBeTruthy();
  expect(previewPopover?.textContent).toContain('#hero-btn');
  const previewJumpBtn = [...previewPopover!.querySelectorAll('button')].find(b => b.textContent?.includes('Preview')) as HTMLButtonElement;
  expect(previewJumpBtn).toBeTruthy();
  await act(async () => previewJumpBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-annot-preview-popover')).toBeNull();
  expect(document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]')).toBeTruthy();

  const sendBtn = document.querySelector('.om-sa-send-btn') as HTMLButtonElement;
  expect(sendBtn).toBeTruthy();
  expect(sendBtn.disabled).toBe(false);
  await act(async () => sendBtn.click());
  await flush();
  await flush();

  expect(lastTurnBody).toBeTruthy();
  expect(lastTurnBody.attachments?.[0]?.kind).toBe('browser-annotation');
  expect(lastTurnBody.attachments?.[0]?.annotation?.element?.selector).toBe('#hero-btn');
  expect(lastTurnBody.attachments?.[0]?.annotation?.comment).toBe('Make button rounded');
});

it('keeps multiplayer games playable in the standalone catalog and sends the game brief to the local Agent', async () => {
  const GAME_CHAT_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  const CREATED_GAME_ID = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  let createGameBody: any = null;
  let createChatBody: any = null;
  let turnBody: any = null;

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const createdChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Neon Arena',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }],
          },
        ],
      });
    }
    if (url.includes('/cloud-api/agent-runtimes')) {
      return json({
        runtimes: [
          {
            id: 'local-direct',
            kind: 'local-direct',
            name: 'This computer',
            status: 'online',
            agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
            runnableAgentIds: ['codex'],
          },
        ],
      });
    }
    if (url.includes(`${SUPER_AGENT_API}/resources`)) {
      return json({ counts: { assets: 0, brandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, motionProjects: 0, designProjects: 0, gameProjects: 0 }, items: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') return json({ conversations: [] });
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      createChatBody = JSON.parse(String(init?.body ?? '{}'));
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/turn` && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return json({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) return json({ conversation: createdChat });
    if (url.endsWith('/cloud-api/games') && method === 'GET') {
      const template = { ...communityGames[0], external: undefined, cover: null, source: 'template', playUrl: '/api/games/example/play/index.html' };
      return json({ games: [
        { ...template, id: 'legacy-arena', title: 'Legacy Arena', multiplayer: true, maxPlayers: 4 },
        ...Array.from({ length: 26 }, (_, i) => ({ ...template, id: `example-${i}`, title: `Example ${i + 1}` })),
      ] });
    }
    if (url.endsWith('/cloud-api/games') && method === 'POST') {
      createGameBody = JSON.parse(String(init?.body ?? '{}'));
      return json({
        game: {
          id: CREATED_GAME_ID,
          title: 'Neon Arena',
          description: createGameBody.prompt,
          genre: createGameBody.genre ?? 'shooter',
          style: createGameBody.style ?? null,
          setting: createGameBody.setting ?? null,
          multiplayer: Boolean(createGameBody.multiplayer),
          maxPlayers: createGameBody.multiplayer ? 4 : 1,
          orientation: createGameBody.orientation ?? 'landscape',
          playableAd: createGameBody.playableAd,
          status: 'draft',
          cover: null,
          playUrl: `/api/games/${CREATED_GAME_ID}/play/index.html`,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          source: 'mine',
          remixOf: null,
          controls: '',
          createdAt: '2026-11-22T00:00:00.000Z',
          updatedAt: '2026-11-22T00:00:00.000Z',
        },
        agentInstruction: 'Use openmotion_game_* tools to build Neon Arena.',
      });
    }
    return json({});
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenGameStudio={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // Enter Game Studio mode inside Super Agent
    const gameStarter = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('Build a game'))!;
    expect(gameStarter).toBeTruthy();
    await act(async () => gameStarter.click());
    await flush();

    // The landing has a model picker in its composer. The conversation toolbar appears when there is a task.
    expect(container.querySelector('.om-sa-stream-head')).toBeNull();
    expect(container.querySelector('.om-sa-composer .om-sa-model-trigger')).toBeTruthy();
    expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('Create and ship playable ads, all in one place');
    expect(container.querySelector('.om-sa-mode-hero-copy p')).toBeNull();
    const genreCards = [...container.querySelectorAll('.om-sa-game-genre-card')];
    expect(genreCards.length).toBe(7);
    expect(genreCards.map(card => card.textContent?.trim())).toContain('Strategy');
    expect(genreCards.map(card => card.textContent?.trim())).toContain('Visual novel');
    expect(genreCards.map(card => card.textContent?.trim())).not.toContain('Story');
    expect(container.querySelector('.om-sa-game-genre-strip')?.textContent).not.toContain('Playable ad');
    expect(container.querySelectorAll('.om-sa-game-showcase-card').length).toBeGreaterThan(0);

    const filters = container.querySelector('.om-sa-showcase-tabs')!;
    const gameTab = [...filters.querySelectorAll('button')].find(tab => tab.querySelector('span')?.textContent === 'All games')!;
    expect([...filters.querySelectorAll('button')].find(tab => tab.textContent?.includes('Brand Kits'))).toBeUndefined();
    const gameCount = Number(gameTab.querySelector('.om-sa-tab-count')?.textContent);
    expect(container.querySelector('.om-sa-showcase-bar .om-sa-showcase-more')).toBeNull();
    expect(container.querySelector('.om-sa-showcase-bar .om-sa-game-bar-controls .om-sa-game-search')).toBeTruthy();
    expect(container.querySelector('.om-sa-showcase-bar .om-sa-game-bar-controls .om-sa-game-sort')).toBeNull();
    expect(container.querySelectorAll('.om-sa-game-showcase-card').length).toBeLessThan(gameCount);
    while (container.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')) {
      const loadMore = container.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')!;
      await act(async () => loadMore.click());
    }
    expect(container.querySelectorAll('.om-sa-game-showcase-card')).toHaveLength(gameCount);
    const legacyCard = container.querySelector('[aria-label="Try game: Legacy Arena"]')?.closest('article');
    expect(legacyCard).toBeTruthy();
    expect(legacyCard?.querySelector('.om-sa-game-tile-remix')).toBeNull();
    expect(container.querySelector('.om-sa-mode-ideas')).toBeNull();
    const composer = getComposerEditor(container);
    const composerGroup = container.querySelector('.om-sa-mode-composer-group')!;
    const composerSlot = composerGroup.querySelector<HTMLElement>('.om-sa-dock-slot')!;
    expect(composerGroup.previousElementSibling?.classList.contains('om-sa-mode-hero')).toBe(true);
    expect(composerGroup.nextElementSibling?.classList.contains('om-sa-showcase-panel')).toBe(true);
    expect(composerSlot.dataset.position).toBe('inline');
    expect(composerSlot.contains(composer)).toBe(true);
    expect(container.querySelector('.om-sa-stream > .om-sa-composer-placement')).toBeNull();

    const footerControls = container.querySelector('.om-sa-game-footer-controls')!;
    const scroller = container.querySelector<HTMLElement>('.om-sa-messages')!;
    const heroTitle = container.querySelector('.om-sa-mode-hero-copy')!;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 800, 600));
    vi.spyOn(heroTitle, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 280 - scroller.scrollTop, 800, 40));
    const scrollToSpy = vi.fn(({ top }: ScrollToOptions) => { scroller.scrollTop = top ?? 0; });
    scroller.scrollTo = scrollToSpy;
    const shooterBadge = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-game-genre-card')]
      .find(card => card.textContent?.includes('Shooter'))!;
    expect(shooterBadge.querySelector('svg')).toBeTruthy();
    expect(container.querySelector('.om-sa-composer-top-bar')).toBeNull();
    await act(async () => {
      shooterBadge.click();
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(shooterBadge.getAttribute('aria-pressed')).toBe('true');
    // Picking a genre tab only sets the brief's genre: the template list and scroll position stay put.
    expect(filters.querySelector('[aria-selected="true"]')).toBe(gameTab);
    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(composerSlot.dataset.position).toBe('inline');
    expect(composer.textContent).toBe('');
    expect(container.querySelector('.om-sa-composer-placeholder')?.textContent).toContain('A wave shooter where you defend a space station');

    const adTab = [...filters.querySelectorAll<HTMLButtonElement>('button')]
      .find(tab => tab.textContent?.startsWith('Playable ad'))!;
    const selectedShortcuts = () => container.querySelectorAll('.om-sa-game-genre-card[aria-pressed="true"]');
    expect(container.querySelector('.om-sa-mode-hero [role="radiogroup"]')).toBeNull();
    expect(footerControls.querySelector('[role="switch"]')).toBeNull();
    const orientationTrigger = footerControls.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
    const orientationRatio = () => orientationTrigger.querySelector('[data-ratio]')?.getAttribute('data-ratio');
    await act(async () => adTab.click());
    expect([...selectedShortcuts()]).toEqual([shooterBadge]);
    expect(filters.querySelector('[aria-selected="true"]')?.textContent).toContain('Playable ad');
    expect(container.querySelectorAll('.om-sa-game-showcase-card[data-orientation="landscape"]')).toHaveLength(0);
    expect(orientationRatio()).toBe('9:16');

    const racingBadge = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-game-genre-card')]
      .find(card => card.textContent?.includes('Racing'))!;
    await act(async () => racingBadge.click());
    expect([...selectedShortcuts()].map(card => card.textContent)).toEqual(['Racing']);
    await act(async () => racingBadge.click());
    expect([...selectedShortcuts()]).toEqual([]);
    await act(async () => shooterBadge.click());
    expect(shooterBadge.getAttribute('aria-pressed')).toBe('true');
    await act(async () => shooterBadge.click());
    expect(shooterBadge.getAttribute('aria-pressed')).toBe('false');
    expect(filters.querySelector('[aria-selected="true"]')?.textContent).toContain('Playable ad');
    expect(composer.textContent).toBe('');

    expect(footerControls).toBeTruthy();
    expect(composer.closest('.om-sa-composer')?.contains(footerControls)).toBe(true);
    expect(footerControls.textContent).toContain('Art style');
    expect(footerControls.textContent).toContain('Setting');
    expect(orientationTrigger.textContent).toBe('Portrait');

    // Open Art style popover and pick Pixel art
    const styleTrigger = [...footerControls.querySelectorAll('button')].find(b => b.textContent?.includes('Art style')) as HTMLButtonElement;
    await act(async () => styleTrigger.click());
    await flush();
    const pixelOption = [...document.querySelectorAll('.om-sa-game-art-option')].find(b => b.textContent?.includes('Pixel art')) as HTMLButtonElement;
    expect(pixelOption).toBeTruthy();
    await act(async () => pixelOption.click());
    await flush();

    const worldSettingTrigger = [...footerControls.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Setting')!;
    await act(async () => worldSettingTrigger.click());
    await flush();
    const worldSettingList = document.querySelector('[role="group"][aria-label="Setting"][data-layout="list"]')!;
    const worldSettingOptions = [...worldSettingList.querySelectorAll<HTMLButtonElement>('button')];
    expect(worldSettingOptions.map(button => button.textContent)).toEqual([
      'Medieval castle', 'Cyberpunk city', 'Retro arcade', 'Modern city', 'Deep space', 'Enchanted forest',
    ]);
    await act(async () => worldSettingOptions[1].click());
    await flush();
    expect(worldSettingTrigger.textContent).toBe('Cyberpunk city');
    expect(styleTrigger.textContent).toBe('Pixel art');

    const layoutOption = (title: string) => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')]
      .find(option => option.querySelector('strong')?.textContent === title)!;
    const chooseLayout = async (title: string) => {
      await act(async () => orientationTrigger.click());
      await flush();
      await act(async () => layoutOption(title).click());
      await flush();
    };

    // Money-making games default to portrait and stay in the same mode when the layout changes.
    expect(orientationRatio()).toBe('9:16');
    await chooseLayout('Landscape');
    expect(orientationRatio()).toBe('16:9');
    expect(orientationTrigger.textContent).toBe('Landscape');
    await act(async () => orientationTrigger.click());
    await flush();
    const resetLayout = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(button => button.textContent === 'Reset')!;
    await act(async () => resetLayout.click());
    await flush();
    expect(orientationRatio()).toBe('9:16');

    await typeInComposer(composer, 'Pixel shooter in space', { clear: true });
    await act(async () => shooterBadge.click());
    expect(composer.textContent).toBe('Pixel shooter in space');
    await act(async () => adTab.click());
    await chooseLayout('Landscape');
    expect(orientationRatio()).toBe('16:9');
    expect(orientationTrigger.hasAttribute('data-active')).toBe(true);
    expect(orientationTrigger.textContent).toBe('Landscape');
    expect([...selectedShortcuts()]).toEqual([shooterBadge]);
    expect(composer.textContent).toBe('Pixel shooter in space');

    // Send the edited brief and start the Super Agent game turn.
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    vi.spyOn(composerSlot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - scroller.scrollTop, 700, 150));
    await act(async () => {
      scroller.scrollTop = 350;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(composerSlot.dataset.position).toBe('compact');
    const summary = composerSlot.querySelector<HTMLButtonElement>('.om-sa-dock-summary')!;
    expect(summary.textContent).toBe('Pixel shooter in space');
    await act(async () => summary.click());
    expect(composerSlot.dataset.position).toBe('expanded');
    await act(async () => {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(composerSlot.dataset.position).toBe('inline');
    expect(getComposerEditor(composerSlot)).toBe(composer);
    expect(composer.textContent).toBe('Pixel shooter in space');

    const sendBtn = container.querySelector('.om-sa-send-btn') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => sendBtn.click());
    await flush();

    expect(createGameBody).toBeNull();
    expect(createChatBody?.intent).toBe('game');
    expect(turnBody?.mode).toBe('game');
    expect(turnBody?.attachments?.some((att: any) => att.kind === 'game-project')).toBeFalsy();
    expect(turnBody?.text).toBe('Pixel shooter in space');
    expect(turnBody?.hiddenInstructions).toContain('Mode: Game Studio');
    expect(turnBody?.hiddenInstructions).toContain('Genre: Shooter');
    expect(turnBody?.hiddenInstructions).toContain('Style: Pixel art');
    expect(turnBody?.hiddenInstructions).toContain('Layout: Landscape (16:9)');
    expect(turnBody?.hiddenInstructions).not.toContain('Portrait (9:16)');
    expect(turnBody?.hiddenInstructions).toContain('opendesign_present');
    expect(turnBody?.hiddenInstructions).toContain('Game type: Ad-revenue game (UI default, non-binding)');
    expect(turnBody?.contextTags).toContainEqual(expect.objectContaining({
      optionKey: 'gameOrientation', label: '16:9', source: 'explicit',
    }));
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toEqual([
      'Game',
      'Shooter',
      'Pixel art',
      'Cyberpunk city',
      '16:9',
      'Ad-revenue game',
    ]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('supports unified Phase 2 Game preview console drawer ("Fix with Agent"), element picking, and Draw strokes', async () => {
  const GAME_CHAT_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  const GAME_ID = '11111111-1111-1111-1111-111111111111';
  const gameChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Orbit Defender',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [],
    artifacts: [
      {
        id: `game:${GAME_ID}`,
        kind: 'game-project',
        title: 'Orbit Defender',
        subtitle: 'shooter · Game Studio',
        projectId: GAME_ID,
        scenario: 'landscape',
        revision: '1',
        url: `/motion-api/games/${GAME_ID}/play/index.html`,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    activeArtifactId: `game:${GAME_ID}`,
    approvals: [],
  };

  const turns: any[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }],
          },
        ],
      });
    }
    if (url.includes('/settings/runtimes')) return json({ runtimes: [] });
    if (url.includes(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [{ ...gameChat }] });
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) return json({ conversation: gameChat });
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/annotations` && init?.method === 'POST') {
      return json({
        id: 'game-shot-1',
        screenshotUrl: `/cloud-api/super-agent/chats/${GAME_CHAT_ID}/annotations/game-shot-1.png`,
        screenshotPath: '/tmp/game-shot-1.png',
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/preview-snapshot` && init?.method === 'POST') {
      return json({
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        mimeType: 'image/png',
        width: 800,
        height: 600,
        pageUrl: `/motion-api/games/${GAME_ID}/play/index.html`,
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/turn` && init?.method === 'POST') {
      turns.push(init.body ? JSON.parse(String(init.body)) : null);
      return json({ conversation: gameChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={GAME_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenGameStudio={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  await act(async () => viewerToggle.click());
  for (let i = 0; i < 30 && !document.querySelector('.om-sa-viewer iframe'); i++) {
    await flush();
  }

  const viewer = document.querySelector('.om-sa-viewer')!;
  const iframe = viewer.querySelector('iframe') as HTMLIFrameElement;
  expect(iframe).toBeTruthy();
  const bridgeToken = new URL(iframe.getAttribute('src')!, 'http://localhost').searchParams.get('omBridge')!;
  expect(bridgeToken).toBeTruthy();

  expect(viewer.querySelector('.om-sa-game-runtime-errors')).toBeNull();
  // A warning from the sandbox stays in the console. An error gets a toolbar action.
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      source: iframe.contentWindow,
      origin: 'null',
      data: { type: 'om:preview-console', token: bridgeToken, level: 'warn', text: 'Low FPS warning', timestamp: 1 },
    }));
  });
  expect(viewer.querySelector('.om-sa-game-runtime-errors')).toBeNull();
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      source: iframe.contentWindow,
      origin: 'null',
      data: { type: 'om:preview-console', token: bridgeToken, level: 'error', text: 'ReferenceError: boss is undefined', timestamp: 2 },
    }));
  });
  const consoleBtn = viewer.querySelector<HTMLButtonElement>('.om-sa-game-runtime-errors')!;
  expect(consoleBtn.getAttribute('aria-label')).toBe('1 runtime error');
  const publishButton = viewer.querySelector<HTMLButtonElement>('.om-sa-publish-trigger')!;
  expect(consoleBtn.parentElement?.nextElementSibling).toBe(publishButton);
  expect(viewer.querySelector('.om-sa-console-drawer')).toBeNull();
  await act(async () => publishButton.click());
  expect(publishButton.getAttribute('aria-pressed')).toBe('true');
  await act(async () => consoleBtn.click());
  expect(publishButton.getAttribute('aria-pressed')).toBe('false');
  const drawer = viewer.querySelector('.om-sa-console-drawer')!;
  expect(drawer.querySelector('.om-sa-console-filter-btn[data-active]')?.textContent).toBe('Errors');
  expect(drawer.textContent).toContain('ReferenceError: boss is undefined');
  expect(drawer.textContent).not.toContain('Low FPS warning');

  const fixBtn = [...drawer.querySelectorAll('button')].find(b => b.textContent?.includes('Fix with Agent')) as HTMLButtonElement;
  await act(async () => fixBtn.click());
  await flush();
  expect(turns.length).toBe(1);
  expect(turns[0].attachments?.[0]?.annotation?.mode).toBe('console');
  expect(turns[0].attachments?.[0]?.annotation?.consoleErrors?.[0]).toContain('boss is undefined');
  const clearBtn = Array.from(drawer.querySelectorAll('button')).find(b => b.textContent === 'Clear')!;
  await act(async () => clearBtn.click());
  expect(viewer.querySelector('.om-sa-game-runtime-errors')).toBeNull();

  // Toggle Annotate -> verify Select (picked via bridge) and Draw freehand stroke
  const annotBtn = viewer.querySelector<HTMLButtonElement>('button[aria-label="Annotate"]')!;
  await act(async () => annotBtn.click());
  await flush();

  const overlay = viewer.querySelector('.om-sa-annot-layer') as HTMLElement;
  expect(overlay.textContent).toContain('Select');
  const frameEl = viewer.querySelector('.om-sa-iframe-frame') as HTMLElement;
  frameEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      source: iframe.contentWindow,
      origin: 'null',
      data: {
        type: 'om:preview-pick',
        token: bridgeToken,
        element: {
          tagName: 'canvas',
          selector: '#game-canvas',
          label: 'GameCanvas',
          htmlPreview: '<canvas id="game-canvas"></canvas>',
          styles: { display: 'block' },
          rect: { x: 10, y: 10, width: 300, height: 200 },
          viewport: { width: 800, height: 600 },
        },
        viewport: { width: 800, height: 600 },
        rect: { x: 10, y: 10, width: 300, height: 200 },
      },
    }));
  });
  await flush();
  expect(viewer.querySelector('.om-sa-annot-badge')?.textContent).toContain('#game-canvas');

  // Clear element pin, switch to Draw mode, draw a stroke, and Attach
  const clearDraftBtn = [...overlay.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Clear') as HTMLButtonElement;
  await act(async () => clearDraftBtn.click());
  const drawBtn = [...overlay.querySelectorAll('button')].find(b => b.textContent?.includes('Draw')) as HTMLButtonElement;
  await act(async () => drawBtn.click());
  await flush();

  const backdrop = overlay.querySelector('.om-sa-annot-backdrop') as HTMLElement;
  backdrop.setPointerCapture = vi.fn();

  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 60 }));
  });
  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 120, clientY: 140 }));
  });
  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 120, clientY: 140 }));
  });
  await flush();

  const noteInput = viewer.querySelector('.om-sa-annot-input') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(noteInput, 'Add explosion glow here');
    noteInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const attachBtn = viewer.querySelector('.om-sa-annot-attach-btn') as HTMLButtonElement;
  await act(async () => attachBtn.click());
  for (let i = 0; i < 80 && !document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]'); i++) {
    await flush();
  }

  const chip = document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]');
  expect(chip?.textContent).toContain('Add explosion glow here');

  const sendBtn = document.querySelector('.om-sa-send-btn') as HTMLButtonElement;
  await act(async () => sendBtn.click());
  await flush();
  expect(turns.length).toBe(2);
  expect(turns[1].attachments?.[0]?.annotation?.mode).toBe('draw');
  expect(turns[1].attachments?.[0]?.annotation?.strokeCount).toBe(1);
  expect(turns[1].attachments?.[0]?.annotation?.strokeBounds).toBeTruthy();

  await act(async () => annotBtn.click());
  const screenshotButton = viewer.querySelector<HTMLButtonElement>(
    '.om-sa-annot-toolbar button[aria-label="Capture screenshot to chat"]',
  )!;
  expect(screenshotButton.textContent).toBe('Screenshot');
  await act(async () => screenshotButton.click());
  for (let i = 0; i < 80 && !document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]'); i++) {
    await flush();
  }
  expect(document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]')?.textContent).toContain('Orbit Defender');
  expect(turns).toHaveLength(2);
  await act(async () => sendBtn.click());
  await flush();
  expect(turns[2]?.attachments?.[0]?.annotation?.mode).toBe('screenshot');
  expect(turns[2]?.attachments?.[0]?.annotation?.screenshotUrl).toContain('game-shot-1.png');
});

it('prompts a hosted guest to sign in before opening a game asset catalog in a new coding conversation', async () => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  const prompt = vi.fn();
  const unsubscribe = subscribeEntitlementModal(prompt);
  onTestFinished(() => { unsubscribe(); setCloudAuthHint(null); setCachedCloudDisklessMode(null); });
  const fetcher = vi.spyOn(globalThis, 'fetch');
  const props = { active: true, chatId: null, onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(),
    onOpenMotionProject: vi.fn(), onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace {...props} requestedMode="coding" /></I18nProvider>));
  await flush();
  if (!container.querySelector('.om-sa-viewer')) {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Artifact Viewer"]')!.click());
  }
  await flush();
  const shortcut = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-shortcut-item')]
    .find(item => item.textContent?.includes('Game asset catalog'));
  expect(shortcut).toBeDefined();
  await act(async () => shortcut!.click());
  expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ mode: 'guest' }));
  expect(fetcher.mock.calls.some(([input, init]) => init?.method === 'POST'
    && /(?:super-agent\/chats|model-catalog\/open)$/.test(String(input)))).toBe(false);
});

it.each([
  { title: '3D model catalog', catalogDimension: undefined, suffix: '', filePath: 'assets/fern.glb', locale: 'en' as const },
  { title: 'Game asset catalog', catalogDimension: '2d' as const, suffix: '&dimension=2d&locale=zh-CN', filePath: 'assets/fern.png', locale: 'zh-CN' as const },
])('opens an Agent catalog named $title, fills the draft and returns from the acquired $filePath', async ({ title, catalogDimension, suffix, filePath, locale }) => {
  await ensureLocaleLoaded(locale);
  const zh = locale === 'zh-CN';
  const expandViewer = zh ? '全屏' : 'Expand viewer';
  const chatId = 'efefefef-aaaa-bbbb-cccc-222222222222';
  const catalog: SuperAgentArtifact = { id: 'model-catalog', kind: 'model-catalog', title, catalogDimension, catalogQuery: 'fern', presentedAt: 4000, createdAt: 4000, updatedAt: 4000 };
  const sourceItem = { id: 'kenney:nature-kit', title: 'Nature Kit', provider: 'kenney', sourceUrl: 'https://kenney.nl/assets/nature-kit', license: 'CC0', downloadable: Boolean(catalogDimension) };
  const chat: SuperAgentChat = { ...sampleChat, id: chatId, approvals: [], artifacts: [], messages: [sampleChat.messages[0]], activeArtifactId: undefined };
  const original = globalThis.fetch;
  const actionPosts: string[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === 'POST' && /\/(?:super-agent|model-catalog)\//.test(path)) actionPosts.push(path);
    if (path === `${SUPER_AGENT_API}/chats/${chatId}`) return Response.json({ conversation: chat });
    if (path === `/motion-api/model-catalog/search?q=fern${suffix}`) return Response.json({ models: [{ id: 'fern1', title: 'Fern', provider: 'Library', downloadable: true }, sourceItem] });
    if (path === '/motion-api/model-catalog/acquire' && String(init?.body).includes(sourceItem.id)) return Response.json({}, { status: 503 });
    if (path === '/motion-api/model-catalog/acquire') return Response.json({ artifact: { id: 'model-file', kind: 'workspace-file', title: filePath, filePath, createdAt: 5000, updatedAt: 5000 } });
    return original(input, init);
  });
  globalThis.fetch = fetcher;
  const props = { active: true, chatId, onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(), onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  await act(async () => root.render(<I18nProvider initialLocale={locale}><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();
  await act(async () => {
    for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
      fn({ data: JSON.stringify({ ...chat, activeArtifactId: catalog.id, artifacts: [catalog], updatedAt: 4000,
        messages: [...chat.messages, { id: `presentation:${catalog.id}`, role: 'assistant', status: 'completed', text: '', createdAt: 4000, artifactIds: [catalog.id] }] }) } as MessageEvent);
    }
  });
  await flush();
  expect(container.querySelector('.om-sa-presented-assets .om-sa-link')?.textContent).toBe(zh ? '游戏素材库' : 'Game asset catalog');
  expect(container.innerHTML).not.toContain(title);
  const item = container.querySelectorAll('.om-model-grid li')[1];
  const editor = getComposerEditor();
  if (catalogDimension) {
    await typeInComposer(editor, 'Keep this draft.');
    await act(async () => item.querySelector<HTMLButtonElement>('.om-model-actions button')!.click());
    expect(editor.textContent).toBe('Keep this draft.');
  }
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${expandViewer}"]`)!.click());
  expect(container.querySelector('[data-viewer-expanded]')).toBeTruthy();
  const exitLabel = zh ? '退出全屏' : 'Exit fullscreen';
  expect(container.querySelector(`button[aria-label="${exitLabel}"]`)).toBeTruthy();
  expect(container.querySelector('.om-sa-close-viewer')).toBeNull();
  const ask = [...item.querySelectorAll('button')].find(button => button.textContent === (zh ? '带入对话使用' : 'Use in chat'))!;
  actionPosts.length = 0;
  await act(async () => ask.click());
  expect(getComposerEditor()).toBe(editor);
  expect(editor.getAttribute('contenteditable')).toBe('true');
  expect(document.activeElement).toBe(editor);
  expect(editor.textContent).toContain(sourceItem.title);
  expect(editor.textContent).toContain(sourceItem.sourceUrl);
  expect(editor.textContent).toContain(sourceItem.license);
  expect(editor.textContent).toContain(sourceItem.id);
  expect(editor.textContent).toContain(chatId);
  expect(editor.textContent).not.toContain('openmotion_asset_manage');
  if (catalogDimension) expect(editor.textContent).toMatch(/^Keep this draft\./);
  const inserted = editor.textContent;
  await act(async () => ask.click());
  expect(editor.textContent).toBe(inserted);
  await typeInComposer(editor, ' My edit.');
  expect(editor.textContent).toMatch(/ My edit\.$/);
  expect(actionPosts).toEqual([]);
  const draftBeforeAcquire = editor.textContent;
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${expandViewer}"]`)!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('.om-model-actions button')!.click());
  expect(fetcher).toHaveBeenCalledWith('/motion-api/model-catalog/acquire', expect.objectContaining({ method: 'POST', body: JSON.stringify({ conversationId: chatId, id: 'fern1' }) }));
  expect(actionPosts).toEqual(['/motion-api/model-catalog/acquire']);
  expect(container.querySelector('.om-model-catalog')).toBeNull();
  expect(container.querySelector('.om-sa-viewer-tabs')?.textContent).toContain(filePath);
  expect(container.querySelector('[data-viewer-expanded]')).toBeNull();
  expect(getComposerEditor()).toBe(editor);
  expect(document.activeElement).toBe(editor);
  expect(editor.textContent?.startsWith(draftBeforeAcquire!)).toBe(true);
  expect(editor.textContent).toContain(zh
    ? `请把刚加入工作区的「Fern」（路径：${filePath}）用到当前游戏里。`
    : `Use “Fern” (${filePath}) that was just added to the workspace in this game.`);
  const backToCatalog = zh ? '返回素材库' : 'Back to asset catalog';
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${backToCatalog}"]`)!.click());
  expect(container.querySelector<HTMLInputElement>('.om-model-catalog input')?.value).toBe('fern');
  expect(container.querySelector('.om-model-dimensions [aria-pressed="true"]')?.textContent).toBe(catalogDimension ? '2D' : '3D');
  const draftAfterAcquire = editor.textContent;
  await act(async () => container.querySelector<HTMLButtonElement>('.om-model-actions button')!.click());
  expect(editor.textContent).toBe(draftAfterAcquire);
});

it('keeps an image-only chat inline after closing the viewer, visiting a building game and receiving the image', async () => {
  const photoId = '68290000-0000-4000-8000-000000000001';
  const gameId = 'abababab-abab-abab-abab-abababababab';
  const photo: SuperAgentChat = { ...sampleChat, id: photoId, intent: 'poster', projectKind: 'workspace',
    state: 'running', approvals: [], messages: [{ id: 'u', role: 'user', text: 'Generate a photograph', createdAt: 1000 }],
    artifacts: [], activeArtifactId: undefined };
  const game: SuperAgentArtifact = { id: 'game:sky', kind: 'game-project', title: 'Sky', projectId: 'sky',
    buildPhase: 'building', createdAt: 1000, updatedAt: 1000 };
  const building: SuperAgentChat = { ...photo, id: gameId, intent: 'game', artifacts: [game], activeArtifactId: game.id };
  const original = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${photoId}`) return Response.json({ conversation: photo });
    if (String(input) === `${SUPER_AGENT_API}/chats/${gameId}`) return Response.json({ conversation: building });
    return original(input, init);
  });
  const renderChat = async (chatId: string) => {
    await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace active chatId={chatId}
      onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
      onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} /></I18nProvider>));
    await flush();
  };
  const viewer = () => container.querySelector('.om-sa-viewer');
  const click = (selector: string) => act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
  await renderChat(gameId);
  expect(viewer()).toBeTruthy();
  await renderChat(photoId);
  expect(viewer()).toBeNull();
  await click('button[aria-label="Artifact Viewer"]');
  await click('button[aria-label="Close viewer"]');
  expect(viewer()).toBeNull();
  await renderChat(gameId);
  expect(viewer()).toBeTruthy();
  await renderChat(photoId);
  expect(viewer()).toBeNull();

  const image = { ...sampleChat.artifacts[1], assetPresentationAt: 4000, presentedAt: 4000 };
  const delivered = { ...photo, state: 'idle', updatedAt: 4000, artifacts: [image], activeArtifactId: image.id,
    messages: [...photo.messages, { id: `presentation:${image.id}`, role: 'assistant', text: '', createdAt: 4000, artifactIds: [image.id] }] };
  await act(async () => {
    for (const listener of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
      listener({ data: JSON.stringify(delivered) } as MessageEvent);
    }
  });
  expect(viewer()).toBeNull();
  await click('.om-sa-presented-assets .om-sa-link');
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);

  await renderChat(gameId);
  await click('button[aria-label="Close viewer"]');
  await act(async () => root.render(null));
  await renderChat(gameId);
  expect(viewer()).toBeNull();
  await click('button[aria-label="Artifact Viewer"]');
  expect(viewer()).toBeTruthy();
});

it('opens only explicit media presentations in a mixed project for the selected chat and keeps its live card available after dismissal', async () => {
  const chatId = 'abcdabcd-aaaa-bbbb-cccc-111111111111';
  const image = { ...sampleChat.artifacts[1], presentedAt: 4000, assetPresentationAt: 4000 };
  let current: SuperAgentChat = { ...sampleChat, id: chatId, approvals: [], state: 'running',
    messages: [sampleChat.messages[0]], artifacts: [], activeArtifactId: undefined };
  const original = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init) => String(input) === `${SUPER_AGENT_API}/chats/${chatId}`
    ? Response.json({ conversation: current }) : original(input, init));
  const props = { active: true, chatId, onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(), onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();
  const emit = async (snapshot: SuperAgentChat) => {
    await act(async () => {
      for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) fn({ data: JSON.stringify(snapshot) } as MessageEvent);
    });
    await flush();
  };
  current = { ...current, activeArtifactId: image.id, artifacts: [sampleChat.artifacts[0], image] };
  await emit(current);
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  current = { ...current, messages: [...current.messages, { id: `presentation:${image.id}`, role: 'assistant', text: '', createdAt: 4000, artifactIds: [image.id] }] };
  await emit({ ...current, id: 'different-chat' });
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  await emit(current);
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!.click());
  await emit({ ...current, artifacts: [sampleChat.artifacts[0], { ...image, presentedAt: 4500 }] });
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-presented-assets .om-sa-link')!.click());
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
  await act(async () => root.render(null));
  current = { ...current, artifacts: [sampleChat.artifacts[0], { ...image, presentedAt: 5000, assetPresentationAt: 5000 }], updatedAt: 5000 };
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
});

it('keeps an open TV canvas tab in the foreground when a standalone media presentation arrives (OPEND-8433)', async () => {
  const chatId = 'eeeeeeee-1111-4222-8333-444444444444';
  const tvArtifact: SuperAgentArtifact = {
    id: 'tv-canvas-1',
    kind: 'web',
    title: 'Short Drama Canvas',
    url: '/opentv-app/projects/proj-tv-1/canvas/canvas-tv-1?cloud=1&embed=studio',
    createdAt: 1000,
    updatedAt: 1000,
    presentedAt: 1000,
  };
  const portraitImage: SuperAgentArtifact = {
    ...sampleChat.artifacts[1],
    id: 'img-portrait-1',
    title: 'Lu Li Portrait',
    presentedAt: 4000,
    assetPresentationAt: 4000,
  };
  let current: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    approvals: [],
    state: 'running',
    messages: [sampleChat.messages[0]],
    artifacts: [tvArtifact],
    activeArtifactId: tvArtifact.id,
  };
  const original = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init) => (
    String(input) === `${SUPER_AGENT_API}/chats/${chatId}`
      ? Response.json({ conversation: current })
      : original(input, init)
  ));
  const props = {
    active: true,
    chatId,
    onChatIdChange: vi.fn(),
    onOpenDesignProject: vi.fn(),
    onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(),
    onOpenBrandKit: vi.fn(),
    onOpenAgentSettings: vi.fn(),
    onOpenMcp: vi.fn(),
  };
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();

  // TV canvas auto-opens in the right viewer.
  expect(container.querySelector('.om-sa-iframe-stage iframe')?.getAttribute('src')).toContain('/opentv-app/projects/proj-tv-1/canvas/canvas-tv-1');

  // Incoming presented image joins open tabs without hijacking active focus away from the TV canvas.
  current = {
    ...current,
    artifacts: [tvArtifact, portraitImage],
    activeArtifactId: portraitImage.id,
    messages: [
      ...current.messages,
      { id: `presentation:${portraitImage.id}`, role: 'assistant', text: '', createdAt: 4000, artifactIds: [portraitImage.id] },
    ],
  };
  await act(async () => {
    for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
      fn({ data: JSON.stringify(current) } as MessageEvent);
    }
  });
  await flush();

  // TV canvas remains active in the foreground.
  expect(container.querySelector('.om-sa-iframe-stage iframe')?.getAttribute('src')).toContain('/opentv-app/projects/proj-tv-1/canvas/canvas-tv-1');
  expect(container.querySelector('.om-sa-media-stage img')).toBeNull();

  // Explicit user click on the chat presentation link still switches to the image preview.
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-presented-assets .om-sa-link')!.click());
  await flush();
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(portraitImage.url);
});

it.each([false, true])('keeps a cloud Motion draft closed until presented (closed manually first: %s)', async closedEarly => {
  const id = 'afafafaf-afaf-4faf-8faf-afafafafafaf';
  const draft: SuperAgentArtifact = {
    id: 'motion:promo', kind: 'motion-project', projectId: 'promo', title: 'Promo',
    revision: '1', createdAt: 2000, updatedAt: 2000,
  };
  const chat: SuperAgentChat = {
    ...sampleChat, id, runtimeId: 'service:pilot', engine: 'pilot', intent: 'video', state: 'running', approvals: [],
    messages: [{ id: 'u', role: 'user', text: 'Make a promo', createdAt: 1000 }],
    activeArtifactId: draft.id, artifacts: [draft],
  };
  const fallback = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = String(input);
    if (url === SUPER_AGENT_API + '/chats' && init?.method === 'POST') return Promise.resolve(Response.json({ conversation: chat, turnStarted: true }));
    if (url === SUPER_AGENT_API + '/chats/' + id) return Promise.resolve(Response.json({ conversation: chat }));
    return fallback(input, init);
  };
  const changeChat = vi.fn();
  const viewer = () => container.querySelector('.om-sa-viewer');
  const emit = async (artifacts: SuperAgentArtifact[], updatedAt: number) => {
    const next = { ...chat, artifacts, activeArtifactId: artifacts[0]?.id, updatedAt };
    await act(async () => {
      for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) fn({ data: JSON.stringify(next) } as MessageEvent);
    });
    await flush();
  };
  await renderNewConversation(null, changeChat);
  await typeInComposer(getComposerEditor(container), 'Make a promo');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await flush();
  expect(changeChat).toHaveBeenCalledWith(id, true);
  expect(viewer()).toBeNull();
  await renderNewConversation(id, changeChat);
  await emit([], 3000);
  await emit([draft], 4000);
  expect(viewer()).toBeNull();
  if (closedEarly) {
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-viewer-toggle')!.click());
    await vi.waitFor(() => expect(viewer()?.querySelector('iframe')?.src).toContain('project=promo'));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!.click());
  }
  const edited = { ...draft, revision: '2' };
  await emit([edited], 5000);
  expect(viewer()).toBeNull();
  const ready = { ...edited, presentedAt: 6000 };
  await emit([ready], 6000);
  if (!closedEarly) {
    await vi.waitFor(() => expect(viewer()?.querySelector('iframe')?.src).toContain('project=promo'));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!.click());
  }
  expect(viewer()).toBeNull();
  await emit([{ ...ready, revision: '3' }], 7000);
  expect(viewer()).toBeNull();
});

it.each(['create response', 'live update'] as const)('waits for a playable cloud game when the draft arrives in the %s', async arrival => {
  const id = 'dadadada-dada-4ada-8ada-dadadadadada';
  const game: SuperAgentArtifact = {
    id: 'game:sky', kind: 'game-project', projectId: 'sky', title: 'Sky',
    buildPhase: 'building', revision: '1', url: '/motion-api/games/sky/play/index.html?revision=1',
    createdAt: 2000, updatedAt: 2000,
  };
  const building: SuperAgentChat = {
    ...sampleChat, id, runtimeId: 'service:pilot', engine: 'pilot', intent: 'game', state: 'running', approvals: [],
    messages: [{ id: 'u', role: 'user', text: 'Make a game', createdAt: 1000 }],
    activeArtifactId: game.id, artifacts: [game],
  };
  let snapshot = arrival === 'create response' ? building : { ...building, activeArtifactId: undefined, artifacts: [] };
  const fallback = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') return Promise.resolve(Response.json({ conversation: snapshot, turnStarted: true }));
    if (url === `${SUPER_AGENT_API}/chats/${id}`) return Promise.resolve(Response.json({ conversation: snapshot }));
    return fallback(input, init);
  };
  const changeChat = vi.fn();
  const viewer = () => container.querySelector('.om-sa-viewer');
  const emit = async (next: SuperAgentChat) => {
    snapshot = next;
    await act(async () => {
      for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) fn({ data: JSON.stringify(next) } as MessageEvent);
    });
    await flush();
  };
  if (arrival === 'create response') {
    await renderNewConversation(null, changeChat);
    await typeInComposer(getComposerEditor(container), 'Make a game');
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    await flush();
    expect(changeChat).toHaveBeenCalledWith(id, true);
    expect(viewer()).toBeNull();
  }
  await renderNewConversation(id, changeChat);
  await emit({ ...building, updatedAt: 3000 });
  expect(viewer()).toBeNull();

  // Older cloud drafts could carry the starter's storage revision, even before validation.
  await emit({ ...building, updatedAt: 4000, artifacts: [{ ...game, playableRevision: '1', presentedAt: 4000 }] });
  expect(viewer()).toBeNull();
  await act(async () => root.render(null));
  await renderNewConversation(id, changeChat);
  expect(viewer()).toBeNull();

  const playable: SuperAgentArtifact = {
    ...game, buildPhase: arrival === 'create response' ? 'playable_preview' : 'ready',
    playableRevision: '2', revision: '2', url: '/motion-api/games/sky/play/index.html?revision=2', updatedAt: 5000,
  };
  await emit({ ...building, updatedAt: 5000, artifacts: [playable] });
  expect(viewer()?.querySelector('iframe')?.getAttribute('src')).toContain('/games/sky/play/index.html');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!.click());
  await emit({ ...building, updatedAt: 6000, artifacts: [{ ...playable, updatedAt: 6000 }] });
  expect(viewer()).toBeNull();
});

it.each([false, true])('preserves the game viewer flow when play while waiting is %s', async playWhileWaiting => {
  const GAME_CHAT_ID = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const GAME_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  const baseChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Celestial Star Journey',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [
      { id: 'u-1', role: 'user', text: 'Build Celestial Star Journey', createdAt: 1000 },
    ],
    artifacts: [],
    approvals: [],
  };

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [{ id: 'codex', label: 'Codex', detected: true, binary: '/usr/local/bin/codex', models: [{ id: 'gpt-5', label: 'GPT-5' }] }],
        defaultAgent: 'codex',
      });
    }
    if (url.endsWith('/super-agent/resources')) return json(sampleResources);
    if (url.endsWith('/super-agent/chats')) return json({ conversations: [{ ...baseChat, messageCount: 1, artifactCount: 0 }] });
    if (url.endsWith(`/super-agent/chats/${GAME_CHAT_ID}`)) return json({ conversation: baseChat });
    if (url.includes(`/games/${GAME_ID}/files`)) return json({ files: [{ path: 'index.html', bytes: 64 }] });
    if (url.includes('/api/account')) return json({ signedIn: false });
    return json({});
  }) as any;

  const onChatIdChange = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={GAME_CHAT_ID}
          onChatIdChange={onChatIdChange}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenGameStudio={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // While building with no ready artifact, the Artifact Viewer stays closed.
  expect(document.querySelector('.om-sa-viewer')).toBeNull();

  const sse = MockEventSource.instances.at(-1)!;
  expect(sse).toBeTruthy();
  const emitChat = async (next: SuperAgentChat) => {
    const listeners = sse.listeners.get('chat') ?? [];
    await act(async () => {
      for (const fn of listeners) {
        fn({ data: JSON.stringify(next) } as MessageEvent);
      }
    });
    await flush();
  };

  // Once the game finishes and calls unified presentation (presentedAt = 5000), viewer auto-opens with the game tab.
  const presentedOnce: SuperAgentChat = {
    ...baseChat,
    state: 'idle',
    updatedAt: 5000,
    activeArtifactId: `game:${GAME_ID}`,
    artifacts: [
      {
        id: `game:${GAME_ID}`,
        kind: 'game-project',
        title: 'Celestial Star Journey',
        subtitle: 'story · Game Studio',
        projectId: GAME_ID,
        scenario: 'landscape',
        revision: 'rev-1',
        url: `/motion-api/games/${GAME_ID}/play/index.html`,
        createdAt: 5000,
        updatedAt: 5000,
        presentedAt: 5000,
      },
    ],
  };
  if (playWhileWaiting) {
    await emitChat({
      ...baseChat,
      state: 'running',
      updatedAt: 4000,
      activeArtifactId: `game:${GAME_ID}`,
      artifacts: [
        {
          id: `game:${GAME_ID}`,
          kind: 'game-project',
          title: 'Celestial Star Journey',
          subtitle: 'story · Game Studio',
          projectId: GAME_ID,
          scenario: 'landscape',
          buildPhase: 'building',
          createdAt: 4000,
          updatedAt: 4000,
          presentedAt: 4000,
        },
      ],
    });
    const play = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => button.textContent?.trim() === 'Play games while you wait')!;
    expect(play).toBeTruthy();
    await act(async () => play.click());
    await flush();
    const trial = container.querySelector('[data-game-feed-stage]');
    expect(trial).not.toBeNull();
    expect(container.textContent).toContain('Build Celestial Star Journey');
    expect(onChatIdChange).not.toHaveBeenCalled();
    expect(document.querySelector('.om-sa-build-wait-banner-action')?.textContent).toBe('Back to my game');
    await emitChat(presentedOnce);
    expect(container.querySelector('[data-game-feed-stage]')).toBe(trial);
    const playBuilt = document.querySelector<HTMLButtonElement>('.om-sa-build-wait-banner-action')!;
    expect(playBuilt.textContent).toBe('Play now');
    await act(async () => playBuilt.click());
    await flush();
    expect(document.querySelector('.om-sa-build-wait-banner')).toBeNull();
  } else {
    await emitChat(presentedOnce);
  }

  let viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  let iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain(`/motion-api/games/${GAME_ID}/play/index.html`);
  expect(iframe?.getAttribute('src')).toContain('rev=rev-1');

  // The workspace toggle stays available in the split layout.
  const closeBtn = container.querySelector<HTMLButtonElement>('.om-sa-viewer-toggle')!;
  expect(closeBtn).toBeTruthy();
  await act(async () => closeBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-viewer')).toBeNull();

  // Passive revision update mid-turn (presentedAt unchanged) must NOT unexpectedly reopen the closed viewer.
  await emitChat({
    ...presentedOnce,
    state: 'running',
    updatedAt: 6000,
    artifacts: [
      {
        ...presentedOnce.artifacts[0],
        revision: 'rev-2',
        updatedAt: 6000,
      },
    ],
  });
  expect(document.querySelector('.om-sa-viewer')).toBeNull();

  // Explicit presentation / turn-end completion advances presentedAt -> automatically re-opens the side pane with the latest revision.
  await emitChat({
    ...presentedOnce,
    state: 'idle',
    updatedAt: 7000,
    artifacts: [
      {
        ...presentedOnce.artifacts[0],
        revision: 'rev-2',
        updatedAt: 7000,
        presentedAt: 7000,
      },
    ],
  });
  viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain('rev=rev-2');
});

it.each([
  ['New task', '.om-sa-new-chat-btn'],
  ['the Super Agent sidebar title', 'button[aria-label="Super Agent · Back to home"]'],
])('clicking %s resets to a clean neutral Super Agent draft without creating a persisted chat until submission', async (_label, selector) => {
  const onChatIdChange = vi.fn();
  const fetchSpy = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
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
  await flush();

  const button = document.querySelector<HTMLButtonElement>(selector)!;
  expect(button).toBeTruthy();

  fetchSpy.mockClear();
  await act(async () => button.click());
  await flush();

  const createCalls = fetchSpy.mock.calls.filter(
    ([input, init]) => String(input) === `${SUPER_AGENT_API}/chats` && init?.method === 'POST',
  );
  expect(createCalls).toHaveLength(0);
  expect(onChatIdChange).toHaveBeenCalledWith(null, false, null);
  expect(document.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBeNull();
  expect(document.querySelector('.om-sa-viewer')).toBeNull();
});

it('renders persistent live progress dock, ticking step timers, and Continue recovery card for stopped or failed runs', async () => {
  const onContinue = vi.fn();

  // 1. Live progress dock with determinate plan progress & streaming reasoning/tool timers
  const baseChat: SuperAgentChat = {
    id: CHAT_ID,
    title: 'Build Racing Game Studio Project',
    intent: 'game',
    engine: 'antigravity',
    permissionMode: 'on-request',
    createdAt: Date.now() - 20_000,
    updatedAt: Date.now(),
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  const liveChat: SuperAgentChat = {
    ...baseChat,
    state: 'running',
    updatedAt: Date.now(),
    lastTurnDurationMs: undefined,
    turnActivity: {
      phase: 'thinking',
      label: 'Antigravity',
      startedAt: Date.now() - 12_400,
      updatedAt: Date.now(),
      plan: [
        { content: 'Read workflow guide', status: 'completed' },
        { content: 'Build racing game canvas', status: 'in_progress' },
        { content: 'Verify and present', status: 'pending' },
      ],
    },
    messages: [
      { id: 'u-1', role: 'user', text: 'Build a racing game', createdAt: Date.now() - 15_000 },
      {
        id: 't-1',
        role: 'tool',
        text: 'openmotion_game_write_files',
        createdAt: Date.now() - 4_000,
        toolEvent: {
          callId: 'call-write',
          tool: 'openmotion_game_write_files',
          label: 'Write game files',
          status: 'running',
          category: 'file_write',
          startedAt: Date.now() - 3_200,
        },
      },
      { id: 'r-empty', role: 'reasoning', text: '', status: 'streaming', createdAt: Date.now() - 3_000 },
      {
        id: 'r-1',
        role: 'reasoning',
        text: 'Preparing track physics and HUD...',
        status: 'streaming',
        createdAt: Date.now() - 2_300,
      },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <div>
          <ExecutionTimeline
            chat={liveChat}
            busy
            sending={false}
            hideInlineStatus
            engineLabel="Antigravity"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onContinue={onContinue}
          />
          <SuperAgentLiveProgressDock
            chat={liveChat}
            busy
            sending={false}
            engineLabel="Antigravity"
          />
        </div>
      </I18nProvider>,
    );
  });
  await flush();

  const dock = document.querySelector('.om-sa-progress-dock')!;
  expect(dock).toBeTruthy();
  expect(dock.textContent).toContain('Thinking…');
  expect(dock.textContent).toContain('1/3 tasks');
  const progressBar = dock.querySelector('.om-sa-progress-bar') as HTMLElement;
  expect(progressBar.getAttribute('data-determinate')).toBe('true');
  expect(progressBar.style.width).toBe('33%');
  expect(document.querySelector('.om-sa-work-summary-timer')).toBeTruthy();
  expect(document.querySelector('.om-sa-work-summary-label')?.textContent).toMatch(/Working for \d+/);
  // Running creative turns default collapsed; expanding reveals the live reasoning row.
  expect(document.querySelectorAll('.om-sa-reasoning-row')).toHaveLength(0);
  const liveToggle = document.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
  expect(liveToggle.getAttribute('aria-expanded')).toBe('false');
  await act(async () => liveToggle.click());
  await flush();
  expect(document.querySelectorAll('.om-sa-reasoning-row')).toHaveLength(1);
  expect(document.querySelector('.om-sa-reasoning-label')?.textContent).toMatch(/Thinking… · \d+(?:\.\d+)?s/);

  // 2. Cancelled mid-run turn renders recovery card with step summary and Continue button
  const cancelledChat: SuperAgentChat = {
    ...baseChat,
    state: 'cancelled',
    error: undefined,
    lastTurnDurationMs: 116_000,
    messages: [
      { id: 'u-1', role: 'user', text: 'Build a racing game', createdAt: 1000 },
      {
        id: 't-done',
        role: 'tool',
        text: 'openmotion_read_workflow',
        createdAt: 2000,
        toolEvent: {
          callId: 'c-done',
          tool: 'openmotion_read_workflow',
          label: 'Read workflow guidance',
          status: 'completed',
          category: 'mcp',
          startedAt: 2000,
          finishedAt: 2006,
          durationMs: 6,
          inputPreview: JSON.stringify({ workflow: 'game', section: 'review' }),
        },
      },
      { id: 'r-old-empty', role: 'reasoning', text: '', status: 'completed', durationMs: 110_000, createdAt: 3000 },
      {
        id: 'r-done',
        role: 'reasoning',
        text: 'Considering 2D widescreen racing...',
        status: 'completed',
        durationMs: 54_000,
        createdAt: 3500,
      },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={cancelledChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={onContinue}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const interruptedCard = document.querySelector('.om-sa-interrupted-card')!;
  expect(interruptedCard).toBeTruthy();
  expect(interruptedCard.textContent).toContain('Stopped before finishing');
  expect(interruptedCard.textContent).toContain('2 steps');
  expect(document.querySelectorAll('.om-sa-reasoning-row')).toHaveLength(1);
  expect(document.querySelector('.om-sa-tool-summary')?.textContent).toBe('Game review rubric');
  expect(document.querySelector('.om-sa-step-time')?.textContent).toBe('6ms');
  const continueBtn = interruptedCard.querySelector('.om-sa-continue-btn') as HTMLButtonElement;
  expect(continueBtn.textContent).toContain('Continue');
  await act(async () => continueBtn.click());
  expect(onContinue).toHaveBeenCalledTimes(1);

  // 3. Failed turn with chat.error also offers Continue inside .om-sa-error-card
  const failedChat: SuperAgentChat = {
    ...cancelledChat,
    state: 'failed',
    error: 'Server restarted while the Agent was running. Click Continue to resume from where it left off.',
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={failedChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={onContinue}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const errorCard = document.querySelector('.om-sa-error-card')!;
  expect(errorCard).toBeTruthy();
  expect(errorCard.textContent).toContain('Server restarted while the Agent was running.');
  const errorContinueBtn = errorCard.querySelector('.om-sa-continue-btn') as HTMLButtonElement;
  expect(errorContinueBtn).toBeTruthy();
  await act(async () => errorContinueBtn.click());
  expect(onContinue).toHaveBeenCalledTimes(2);
});

it('auto-enters Game mode when opened from Game Studio, plays games in Artifact Viewer without creating empty chats, and supports remix selection', async () => {
  // The trial pool includes an extra playable title that is absent from All games.
  const trials = await import('../motion/game/externalPlayableGames');
  const external = vi.spyOn(trials, 'getExternalPlayableGamesSnapshot').mockReturnValue([
    { ...communityGames[0], id: 'external-trial-only' },
  ]);
  onTestFinished(() => external.mockRestore());
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  onTestFinished(() => vi.unstubAllGlobals());
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  let chatCreateCalls = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/cloud-api/super-agent/chats') && method === 'POST') {
      chatCreateCalls += 1;
    }
    if (url.includes('/cloud-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/cloud-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if ((url.includes('/motion-api/games') || url.includes('/cloud-api/games'))) return jsonResponse({ games: [] });
    return jsonResponse({});
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="game"
          requestedGameId="community-little-prince"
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
  await flush();
  await flush();

  // Opening a game directly leaves the composer and template browser available beside the trial.
  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('game');
  expect(container.querySelector('.om-sa-mode-hero')).toBeNull();
  expect(container.querySelector('.om-sa-stream-head')).toBeNull();
  expect(container.querySelector('.om-sa-game-search input')).toBeTruthy();
  expect(container.querySelector('.om-sa-game-sort [role="combobox"]')).toBeNull();
  const landscapeTile = container.querySelector<HTMLElement>('article.om-sa-game-tile[data-orientation="landscape"] .om-sa-game-tile-cover');
  const portraitTile = container.querySelector<HTMLElement>('article.om-sa-game-tile[data-orientation="portrait"] .om-sa-game-tile-cover');
  expect(landscapeTile?.style.aspectRatio).toBe(`${16 / 10} / 1`);
  expect(portraitTile?.style.aspectRatio).toBe(`${16 / 10} / 1`);
  expect(container.querySelector('.om-sa-game-tile-play-badge')).toBeNull();
  expect(container.querySelector('.om-sa-game-tile:not([data-playing]) .om-sa-game-tile-play-meta .om-sa-showcase-action-cue')?.textContent).toBe('Try game');

  // requestedGameId opens immediately in the right-hand Artifact Viewer without creating an empty chat
  const viewer = container.querySelector('.om-sa-viewer');
  expect(viewer).toBeTruthy();
  expect(viewer?.textContent).toContain('The Little Prince: Star Journey');
  expect(viewer?.querySelector('button[aria-label="Close viewer"]')).toBeTruthy();
  expect(viewer?.querySelector('.om-sa-publish-trigger')).toBeNull();
  const targetTrigger = viewer?.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  expect(targetTrigger?.textContent).toContain('The Little Prince: Star Journey');
  await act(async () => targetTrigger.click());
  await flush();
  expect(document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')?.value).toBe('littleprince.dev');
  await act(async () => targetTrigger.click());
  await flush();
  expect(chatCreateCalls).toBe(0);

  // Clicking "Remix" in the game feed rail adds a template chip and editable prompt.
  const viewerUseBtn = viewer?.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Remix"]')!;
  expect(viewerUseBtn).toBeTruthy();
  expect(viewerUseBtn.textContent).toContain('Remix');
  await act(async () => viewerUseBtn.click());
  await flush();
  const remixChip = container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip');
  expect(remixChip?.textContent).toContain('The Little Prince: Star Journey');
  expect(remixChip?.querySelector('.om-sa-chip-main [data-odui-icon="gamepad-line"]')).toBeTruthy();
  expect(remixChip?.querySelector('img')).toBeNull();
  // Single chip relies on its own × remove button without a redundant Clear button
  expect(container.querySelector('.om-sa-composer-chips .om-sa-chip-clear')).toBeNull();

  const gameInput = getComposerEditor(container);
  expect(gameInput.textContent).toBe('Make a game based on The Little Prince: Star Journey.');
  expect((container.querySelector('.om-sa-send-btn') as HTMLButtonElement).disabled).toBe(false);
  const topBarAfterRemix = container.querySelector('.om-sa-game-footer-controls')!;
  expect(topBarAfterRemix.querySelector('.om-sa-composer-top-pill')?.textContent).toBe('Art style');
  expect(topBarAfterRemix.textContent).toContain('Art style');
  expect(topBarAfterRemix.querySelector('button[aria-haspopup="listbox"] [data-ratio="9:16"]')).not.toBeNull();
  expect(topBarAfterRemix.querySelectorAll('[data-active]').length).toBe(1);

  // Removing the Remix chip clears the chip tray and restores the default Game placeholder
  const removeRemixChip = container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')!;
  await act(async () => removeRemixChip.click());
  await flush();
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  expect(gameInput.textContent).toBe('');

  // Selecting a gallery template fills an editable draft and preserves user edits across toggles.
  // The list pages its results, so search for this community racer.
  const racingGame = communityGames.find(game => game.id === 'community-turbo-kart')!;
  const searchInput = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, racingGame.title);
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
  const racingRemixBtn = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile-remix[aria-label="Remix: ${racingGame.title}"]`)!;
  await act(async () => racingRemixBtn.click());
  expect(gameInput.textContent).toBe(`Make a game based on ${racingGame.title}.`);
  expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
  await act(async () => racingRemixBtn.click());
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  expect(container.querySelector('[data-testid="composer-remix-glow"]')).toBeNull();
  expect(gameInput.textContent).toBe('');
  await act(async () => racingRemixBtn.click());
  await typeInComposer(gameInput, 'Make the race three laps.', { clear: true });
  await act(async () => racingRemixBtn.click());
  expect(gameInput.textContent).toBe('Make the race three laps.');

  // Selecting another template when user has already typed preserves their prompt text untouched
  await act(async () => racingRemixBtn.click());
  expect(gameInput.textContent).toBe('Make the race three laps.');

  // Clear the search so the rest of the AAA batch shows again.
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, '');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();

  // Clicking a masonry card cover opens it directly in the viewer (with preconnect on focus)
  const sampleCommunity = communityGames.find(game => game.id === 'community-turbo-kart')!;
  const communityCover = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile-cover[aria-label="Try game: ${sampleCommunity.title}"]`)!;
  expect(communityCover.closest('.om-sa-game-tile')?.querySelector(`a[href="${sampleCommunity.external!.postUrl}"]`)).toBeNull();
  const origin = new URL(sampleCommunity.external!.url).origin;
  await act(async () => communityCover.focus());
  await vi.waitFor(() => expect(document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)).toBeTruthy());

  await act(async () => communityCover.click());
  const gameFrame = () => container.querySelector<HTMLIFrameElement>(`iframe[title="${sampleCommunity.title}"]`);
  const originalFrame = gameFrame();
  expect(originalFrame?.getAttribute('src')).toBe(sampleCommunity.external!.url);
  expect(container.querySelector('.om-sa-mode-hero')).toBeNull();
  expect(container.querySelector('.om-sa-stream-head')).toBeNull();
  expect(communityCover.closest('.om-sa-game-tile')?.querySelector('.om-sa-game-tile-play-meta [data-playing]')?.textContent).toBe('Playing');

  expect(viewer?.querySelector('button[aria-label="Browser options"]')).toBeNull();
  const moreActions = viewer!.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="More actions"]')!;
  await act(async () => moreActions.click());
  await flush();
  const menu = document.querySelector('.om-gf-more-menu')!;
  const menuItems = [...menu.querySelectorAll('[role="menuitem"]')];
  expect(menuItems.some(item => item.textContent === 'Open external')).toBe(true);
  const credit = menuItems.at(-1);
  expect(credit?.textContent).toBe(`Original author · ${sampleCommunity.external!.author}`);
  expect(credit?.getAttribute('href')).toBe(sampleCommunity.external!.postUrl);
  expect(credit?.getAttribute('target')).toBe('_blank');
  expect(menu.lastElementChild).toBe(credit);
  const allGames = [...container.querySelectorAll('.om-sa-showcase-tabs button')].find(tab => tab.textContent?.includes('All games'))!;
  const count = allGames.querySelector('.om-sa-tab-count')!.textContent;
  const info = menuItems.find(item => item.textContent === 'Game info') as HTMLButtonElement;
  await act(async () => info.click());
  expect(viewer!.querySelector('.om-gf-info-card')?.textContent).toContain(`${count} games in library`);
  await act(async () => viewer!.querySelector<HTMLButtonElement>('.om-gf-info-close')!.click());
  await flush();

  await act(async () => communityCover.click());
  expect(gameFrame()).toBe(originalFrame);

  const reload = container.querySelector<HTMLButtonElement>('.om-sa-viewer button[aria-label="Reload"]')!;
  await act(async () => reload.click());
  expect(gameFrame()).not.toBe(originalFrame);

  // Hero cards are display-only; games are opened from the template list.

  const search = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(search, 'Gate Legion');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const bundledCover = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover[aria-label="Try game: Gate Legion"]')!;
  expect(bundledCover).toBeTruthy();
  await act(async () => bundledCover.click());
  await flush();

  const trialFrame = viewer?.querySelector<HTMLIFrameElement>('iframe[title="Gate Legion"]');
  expect(trialFrame?.getAttribute('src')).toContain('/motion-api/games/gate-legion/play/index.html');
  expect(trialFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('mobile');
  expect(viewer?.querySelector('.om-gf-rail button[aria-label="Remix"]')).not.toBeNull();
  expect(viewer?.querySelector('.om-gf-rail button[aria-label="Share"]')).not.toBeNull();
  expect(viewer?.querySelector('.om-sa-view-mode-trigger, .om-sa-annotate-btn, .om-sa-publish-trigger')).toBeNull();
  const trialViewport = viewer!.querySelector<HTMLButtonElement>('button[aria-label="Viewport presets"]')!;
  await act(async () => trialViewport.click());
  const desktopPreset = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-device-menu [role="menuitemradio"]')]
    .find(button => button.textContent?.includes('Desktop'))!;
  await act(async () => desktopPreset.click());
  expect(trialFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('desktop');
  expect(viewer?.querySelector('iframe[title="Gate Legion"]')).toBe(trialFrame);

  // Switching to New tab inside Game mode keeps data-stage-viewer & studioMode locked, and typing a URL opens a local web tab without jumping or mutating the left chat/composer
  expect(container.querySelector('.om-super-agent')?.getAttribute('data-stage-viewer')).toBe('true');
  await typeInComposer(gameInput, 'Keep my draft intact', { clear: true });
  const switcherForNewTab = viewer!.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcherForNewTab.click());
  await flush();
  const newTabBtn = document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!;
  expect(newTabBtn).toBeTruthy();
  await act(async () => newTabBtn.click());
  await flush();
  expect(container.querySelector('.om-super-agent')?.getAttribute('data-stage-viewer')).toBe('true');
  expect(viewer?.getAttribute('data-studio-mode')).toBe('game');

  const newTabSearchInput = viewer!.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  expect(newTabSearchInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(newTabSearchInput, 'example.com');
    newTabSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
    newTabSearchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
  await vi.waitFor(async () => {
    await flush();
    expect(viewer?.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://example.com/');
  }, { timeout: 5000 });
  expect(viewer?.querySelector('[data-testid="mock-web-browser"]')?.getAttribute('data-endpoint')).toContain('/cloud-api/super-agent/browser/');
  expect(container.querySelector('.om-sa-stream-head')).toBeTruthy();
  expect(chatCreateCalls).toBe(0);
  expect(gameInput.textContent).toBe('Keep my draft intact');
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();

  // Can switch back to the open game tab from the switcher without losing tabs
  const switcherOnWebTab = viewer!.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcherOnWebTab.click());
  await flush();
  const gameTabOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-tab-select')].find(b => b.textContent?.includes('Gate Legion'))!;
  expect(gameTabOption).toBeTruthy();
  await act(async () => gameTabOption.click());
  await flush();
  expect(viewer?.querySelector('iframe[title="Gate Legion"]')).toBeTruthy();
  expect(container.querySelector('.om-sa-stream-head')).toBeNull();

  // Closing the last game preview tab via the switcher collapses the split viewer back to the full homepage
  const closeAllPreviewTabs = async () => {
    for (let i = 0; i < 10; i++) {
      if (!container.querySelector('.om-sa-viewer')) break;
      if (!document.querySelector('.om-sa-game-tab-close')) {
        const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]');
        if (!switcher) break;
        await act(async () => switcher.click());
        await flush();
      }
      const closeTab = document.querySelector<HTMLButtonElement>('.om-sa-game-tab-close');
      if (!closeTab) break;
      await act(async () => closeTab.click());
      await flush();
    }
  };
  await closeAllPreviewTabs();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();

  expect(container.querySelector('.om-sa-mode-showcase[data-game-layout="tabs"]')).toBeTruthy();
  expect(container.querySelector('.om-sa-game-deck')).toBeTruthy();
  expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('Create and ship playable ads, all in one place');
  expect(container.querySelector('.om-sa-game-showcase-nav .om-sa-game-bar-surprise')).toBeNull();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
});

const firstGamePublication = '55555555-5555-4555-8555-555555555555';
const nextGamePublication = '66666666-6666-4666-8666-666666666666';

it('follows the owned game opened by the Game Studio route only while its preview is active', async () => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  onTestFinished(() => {
    settings.enableIframePageLoading = loadFrames;
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
  });

  const game = { ...communityGames[0], id: 'owned-preview', title: 'Owned preview', source: 'mine' as const,
    external: undefined, multiplayer: false, status: 'ready', playUrl: '/motion-api/games/owned-preview/play/index.html' };
  const fallback = globalThis.fetch;
  let revision = 'opening';
  let cardReads = 0;
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = new URL(String(input), location.href);
    if (url.pathname === '/cloud-api/games') return Response.json({ games: [], counts: { all: 0 }, total: 0, nextOffset: null });
    if (url.pathname === `/cloud-api/games/${game.id}/card`) {
      cardReads++;
      return Response.json({ ...game, deliveredShelfRevision: revision });
    }
    if (url.pathname === `/cloud-api/games/${game.id}/preview-url`) {
      const pin = url.searchParams.get('revision');
      return Response.json({ url: `/signed/${pin}/index.html`, revision: pin });
    }
    return fallback(input, init);
  });
  const render = (active: boolean) => act(async () => root.render(<I18nProvider initialLocale="en">
    <SuperAgentWorkspace active={active} isGameStudioRoute chatId={null} requestedMode="game" requestedGameId={game.id}
      onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
      onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
  </I18nProvider>));
  const frame = () => container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe');
  await render(true);
  await flush();
  expect(frame()?.src).toContain('/signed/opening/index.html');

  await render(false);
  const before = cardReads;
  revision = 'external-save';
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(cardReads).toBe(before);
  expect(frame()).toBeNull();

  await render(true);
  await flush();
  expect(frame()?.src).toContain('/signed/external-save/index.html');
});

it.each(['game route', 'pinned bookmark', 'reskin tile'] as const)('copies the opened Prism trial from the %s and sends later edits to that copy', async entry => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  onTestFinished(() => { setCloudAuthHint(null); setCachedCloudDisklessMode(null); });
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  onTestFinished(() => { settings.enableIframePageLoading = loadFrames; });
  const card = { ...communityGames[0], id: 'trial-lantern', title: 'Trial Lantern', genre: 'platformer' as const,
    source: 'template' as const, external: undefined, multiplayer: false, templatePublicationId: firstGamePublication,
    remix: { skins: [
      { id: 'original', name: 'Original', thumb: 'assets/original.png' },
      { id: 'sea', name: 'Sea', thumb: 'assets/sea.png' },
    ], params: [] },
    playUrl: '/api/games/trial-lantern/play/index.html' };
  const copy = { ...card, id: 'my-trial-copy', title: 'My Trial Lantern', status: 'draft', source: 'mine', templatePublicationId: undefined,
    remixOf: card.id, remixOfPublicationId: card.templatePublicationId, shelfProjectId: 'prj_0123456789abcdef01234567', shelfRevision: '1' };
  let catalogCard = entry === 'pinned bookmark' ? { ...card, templatePublicationId: nextGamePublication } : card;
  const requests: { templatePublicationId: string; requestId: string }[] = [];
  const chatRequestIds: string[] = [];
  let turn: { requestId: string; attachments: { kind: string; id: string }[] } | undefined;
  let chat: SuperAgentChat = { ...sampleChat, id: '4ae7bcbc-ae79-40bd-97d9-563f71df4794', state: 'idle', intent: 'game', messages: [], approvals: [], artifacts: [] };
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    if (url === '/cloud-api/games') return Response.json({ games: [catalogCard, copy], templateSource: 'prism' });
    if (url.startsWith('/cloud-api/games?')) return Response.json({ games: [catalogCard], counts: { all: 1 }, total: 1, nextOffset: null });
    if (url === `/cloud-api/games/${card.id}/card?details=play`) return Response.json(catalogCard);
    if (url === `/cloud-api/games/${card.id}/card?templatePublicationId=${firstGamePublication}&details=play`) return Response.json(card);
    if (url === `/cloud-api/games/${copy.id}/card`) return Response.json(copy);
    if (url === `/cloud-api/games/${copy.id}/remix-state`) return Response.json(copy);
    if (url === `/cloud-api/games/${card.id}/remix`) {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) return Response.json({ error: 'Retry the copy' }, { status: 503 });
      return Response.json({ game: requests.length === 2 ? copy : { ...copy, id: 'second-trial-copy' }, agentInstruction: 'Edit the independent game.' });
    }
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      const { initialArtifact, requestId } = JSON.parse(String(init.body));
      chatRequestIds.push(requestId);
      if (chatRequestIds.length === 1) return Response.json({ error: 'Retry the chat' }, { status: 503 });
      chat = { ...chat, artifacts: [{ ...initialArtifact, createdAt: 1, updatedAt: 1 }] };
      return Response.json({ conversation: chat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chat.id}`) return Response.json({ conversation: chat });
    if (url.endsWith('/turn') && init?.method === 'POST') {
      turn = JSON.parse(String(init.body));
      return Response.json({ conversation: chat });
    }
    return fallback(input, init);
  });
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace active chatId={null} requestedMode="game" requestedGameId={entry === 'reskin tile' ? undefined : card.id}
    requestedGamePublicationId={entry === 'pinned bookmark' ? firstGamePublication : undefined} onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
    onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} /></I18nProvider>));
  await flush();
  await flush();
  if (entry === 'reskin tile') {
    const tile = await vi.waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>(`[data-game-preview-id="${card.id}"] [data-testid="remix-strip-open"]`);
      expect(button).toBeTruthy();
      return button!;
    });
    await act(async () => tile.click());
    await flush();
  }
  const toggle = () => container.querySelector<HTMLButtonElement>('[data-testid="feed-rail-reskin"]')!;
  const panel = () => container.querySelector('[data-testid="game-remix-panel"]');
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(panel()?.querySelector('[data-skin="sea"] img')?.getAttribute('src')).toContain(`.publication/${firstGamePublication}/`);
  await act(async () => toggle().click());
  expect(panel()).toBeNull();
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  const remixButton = () => container.querySelector<HTMLButtonElement>('.om-gf-rail-item[data-action="remix"] button')!;
  expect(remixButton()).toBeTruthy();
  expect(container.querySelector('.om-sa-viewer iframe')?.getAttribute('src')).toContain(`templatePublicationId=${firstGamePublication}`);
  expect(requests).toHaveLength(0);
  catalogCard = { ...card, templatePublicationId: nextGamePublication };
  await act(async () => { remixButton().click(); remixButton().click(); });
  expect(requests).toEqual([{ templatePublicationId: firstGamePublication, requestId: expect.any(String) }]);
  await act(async () => remixButton().click());
  await flush();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  await act(async () => remixButton().click());
  await flush();
  expect(requests).toHaveLength(2);
  expect(chatRequestIds).toEqual([requests[0].requestId, requests[0].requestId]);
  expect(chat.artifacts[0]).toMatchObject({ projectId: copy.id, url: `/motion-api/games/${copy.id}/play/index.html` });
  expect(container.querySelector('.om-sa-viewer')?.textContent).toContain(copy.title);
  expect(container.querySelector('.om-sa-viewer iframe')?.getAttribute('src')).toContain(`/games/${copy.id}/play/index.html`);
  expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
  expect(turn).toBeUndefined();
  await typeInComposer(getComposerEditor(container), 'Make the lantern blue.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  await flush();
  expect(turn?.attachments).toEqual([expect.objectContaining({ kind: 'game-project', id: copy.id })]);
  expect(turn?.requestId).not.toBe(requests[0].requestId);
  expect(requests).toHaveLength(2);
  const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher.click());
  await flush();
  const original = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-tab-select')].find(button => button.textContent?.includes(card.title) && !button.textContent?.includes(copy.title))!;
  await act(async () => original.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer iframe')?.getAttribute('src')).toContain(`templatePublicationId=${firstGamePublication}`);
  if (entry === 'reskin tile') {
    if (!panel()) await act(async () => toggle().click());
    await act(async () => panel()!.querySelector<HTMLButtonElement>('[data-skin="sea"]')!.click());
    await act(async () => panel()!.querySelector<HTMLButtonElement>('[data-testid="remix-make-mine"]')!.click());
  } else {
    await act(async () => remixButton().click());
  }
  await flush();
  expect(requests).toHaveLength(3);
  if (entry === 'reskin tile') expect(requests[2]).toMatchObject({ ready: true, customization: { skinId: 'sea' } });
  expect(requests[2].templatePublicationId).toBe(firstGamePublication);
  expect(requests[2].requestId).not.toBe(requests[0].requestId);
  expect(chatRequestIds[2]).toBe(requests[2].requestId);
  expect(chat.artifacts[0].projectId).toBe('second-trial-copy');
});

it('copies a cloud trial and sends AI hero drawing as the copy conversation\'s first turn', async () => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  onTestFinished(() => { setCloudAuthHint(null); setCachedCloudDisklessMode(null); });
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  onTestFinished(() => { settings.enableIframePageLoading = loadFrames; });
  const card = { ...communityGames[0], id: 'trial-hero', title: 'Trial Hero', genre: 'platformer' as const,
    source: 'template' as const, external: undefined, multiplayer: false, templatePublicationId: firstGamePublication,
    remix: { skins: [{ id: 'original', name: 'Original', thumb: 'assets/original.png', hero: 'assets/hero.png' }], params: [],
      heroAsset: 'hero', heroAi: { enabled: true } },
    playUrl: '/api/games/trial-hero/play/index.html' };
  const copy = { ...card, id: 'my-hero-copy', title: 'My Trial Hero', status: 'draft', source: 'mine', templatePublicationId: undefined,
    remixOf: card.id, remixOfPublicationId: card.templatePublicationId, shelfProjectId: 'prj_0123456789abcdef01234568', shelfRevision: '1' };
  const turns: Array<{ prompt?: string; message?: string; attachments: { kind: string; id: string }[] }> = [];
  let chat: SuperAgentChat = { ...sampleChat, id: '5ae7bcbc-ae79-40bd-97d9-563f71df4795', state: 'idle', intent: 'game', messages: [], approvals: [], artifacts: [] };
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    if (url === '/cloud-api/games') return Response.json({ games: [card, copy], templateSource: 'prism' });
    if (url.startsWith('/cloud-api/games?')) return Response.json({ games: [card], counts: { all: 1 }, total: 1, nextOffset: null });
    if (url.startsWith(`/cloud-api/games/${card.id}/card`)) return Response.json(card);
    if (url === `/cloud-api/games/${copy.id}/card`) return Response.json(copy);
    if (url === `/cloud-api/games/${copy.id}/remix-state`) return Response.json(copy);
    if (url === `/cloud-api/games/${card.id}/remix`) return Response.json({ game: copy, agentInstruction: 'Edit the independent game.' });
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      const { initialArtifact } = JSON.parse(String(init.body));
      chat = { ...chat, artifacts: [{ ...initialArtifact, createdAt: 1, updatedAt: 1 }] };
      return Response.json({ conversation: chat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chat.id}`) return Response.json({ conversation: chat });
    if (url.endsWith('/turn') && init?.method === 'POST') {
      turns.push(JSON.parse(String(init.body)));
      return Response.json({ conversation: chat });
    }
    return fallback(input, init);
  });
  onTestFinished(() => { globalThis.fetch = fallback; });
  // The route follows the conversation the workspace opens, as the app shell does.
  function Routed() {
    const [chatId, setChatId] = useState<string | null>(null);
    return (
      <SuperAgentWorkspace active chatId={chatId} requestedMode="game" requestedGameId={chatId ? undefined : card.id}
        onChatIdChange={id => setChatId(id)} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
    );
  }
  await act(async () => root.render(<I18nProvider initialLocale="en"><Routed /></I18nProvider>));
  await flush();
  await flush();
  const heroAi = await vi.waitFor(() => {
    const button = container.querySelector<HTMLButtonElement>('[data-testid="game-remix-panel"] [data-testid="remix-hero-ai"]');
    expect(button).toBeTruthy();
    return button!;
  });
  await act(async () => heroAi.click());
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[data-testid="remix-hero-example"]')[0]!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="remix-hero-generate"]')!.click());
  await flush();
  await flush();
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  expect(JSON.stringify(turns[0])).toContain('Draw a new hero for this game with AI: ');
  expect(turns[0].attachments).toEqual([expect.objectContaining({ kind: 'game-project', id: copy.id })]);
  expect(chat.artifacts[0].projectId).toBe(copy.id);
});

it('sends a blank-template brief to the cloud Agent without creating a game first (OPEND-6489)', async () => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  onTestFinished(() => { setCloudAuthHint(null); setCachedCloudDisklessMode(null); });
  const gameId = '33333333-3333-4333-8333-333333333333';
  const chatId = '22222222-2222-4222-8222-222222222222';
  const calls: Array<{ operation: string; body: Record<string, any> }> = [];
  const chat = { id: chatId, title: 'Space racer', engine: 'codex', model: 'default', state: 'idle', intent: 'game', messages: [], artifacts: [], approvals: [] };
  const originalFetch = globalThis.fetch;
  onTestFinished(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const pathname = new URL(String(input), 'http://localhost').pathname;
    const method = init?.method || 'GET';
    const agent = { id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] };
    if (pathname.endsWith('/settings/agents')) return Response.json({ agents: [agent] });
    if (pathname.endsWith('/agent-runtimes')) return Response.json({ runtimes: [{ id: 'pilot', kind: 'cloud', status: 'online', name: 'Cloud', agents: [agent], runnableAgentIds: ['codex'] }] });
    if (method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (pathname === '/cloud-api/games') {
        calls.push({ operation: 'game', body });
        return Response.json({ game: { ...communityGames[0], genre: 'casual', external: undefined, controls: 'Arrows', multiplayer: false, cover: null, style: null, setting: null, id: gameId, title: 'Space racer', source: 'mine', status: 'draft', description: body.prompt, shelfProjectId: 'prj_space', shelfRevision: '1', playUrl: '/motion-api/games/' + gameId + '/play/index.html' }, agentInstruction: 'Build the bound game.' });
      }
      if (pathname === SUPER_AGENT_API + '/chats') {
        calls.push({ operation: 'chat', body });
        return Response.json({ conversation: chat });
      }
      if (pathname === SUPER_AGENT_API + '/chats/' + chatId + '/turn') {
        calls.push({ operation: 'turn', body });
        return Response.json({ conversation: { ...chat, state: 'running' } });
      }
    }
    if (pathname === SUPER_AGENT_API + '/chats/' + chatId) return Response.json({ conversation: chat });
    return Response.json({ conversations: [], agents: [], runtimes: [], games: [], total: 0, nextOffset: null, items: [], counts: { all: 0, total: 0 } });
  });
  await act(async () => root.render(
    <I18nProvider initialLocale="en"><SuperAgentWorkspace active chatId={null} requestedMode="game"
      onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
      onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} /></I18nProvider>,
  ));
  await flush();
  await typeInComposer(getComposerEditor(container), 'Build a space racer');
  await flush();
  const send = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  expect(send.disabled, send.outerHTML).toBe(false);
  await act(async () => send.click());
  await flush();
  // The cloud Agent creates the game itself, so Studio makes no game before the turn.
  expect(calls.map(call => call.operation)).toEqual(['chat', 'turn']);
  const [conversation, turn] = calls.map(call => call.body);
  expect(conversation.requestId).toMatch(/^og-first:/);
  expect(turn.requestId).toBe(conversation.requestId);
  expect(conversation.intent).toBe('game');
  expect(turn.text).toContain('Build a space racer');
  expect(turn.attachments ?? []).not.toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'game-project' })]));
});

it('keeps the selected publication and composer remix options through a failed cloud copy', async () => {
  const publication = firstGamePublication;
  setCachedCloudDisklessMode(true);
  onTestFinished(() => setCachedCloudDisklessMode(null));
  const REMIX_CHAT_ID = '22222222-2222-2222-2222-222222222222';
  const REMIXED_GAME_ID = '33333333-3333-3333-3333-333333333333';
  const localTemplate = {
    id: 'local-lantern-hop',
    templatePublicationId: publication,
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer',
    style: 'illustrated',
    setting: 'fantasy',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    playableAd: false,
    status: 'published',
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  let remixEndpointCalls = 0;
  let remixRequestBody: any = null;
  let interruptCopy!: () => void;
  const firstCopy = new Promise<void>(resolve => { interruptCopy = resolve; });
  let retryId: string | undefined;
  let chatRequestId: string | undefined;
  let turnBody: any = null;
  const createdChat: SuperAgentChat = {
    id: REMIX_CHAT_ID,
    title: 'Remix · Lantern Hop',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/cloud-api/super-agent/chats') && method === 'POST' && !url.includes('/turn')) {
      chatRequestId = JSON.parse(String(init?.body)).requestId;
      return jsonResponse({ conversation: createdChat });
    }
    if (url.includes(`/cloud-api/super-agent/chats/${REMIX_CHAT_ID}/turn`) && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url.includes(`/cloud-api/super-agent/chats/${REMIX_CHAT_ID}`)) return jsonResponse({ conversation: createdChat });
    if (url.includes('/cloud-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/cloud-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/cloud-api/games/local-lantern-hop/remix') && method === 'POST') {
      remixEndpointCalls += 1;
      remixRequestBody = JSON.parse(String(init?.body ?? '{}'));
      if (remixEndpointCalls === 1) {
        retryId = remixRequestBody.requestId;
        await firstCopy;
        return jsonResponse({ error: 'Copy interrupted' }, 503);
      }
      return jsonResponse({
        game: {
          ...localTemplate,
          ...remixRequestBody,
          id: REMIXED_GAME_ID,
          source: 'mine',
          remixOf: localTemplate.id,
          playUrl: `/motion-api/games/${REMIXED_GAME_ID}/play/index.html`,
        },
        agentInstruction: 'Use openmotion_game_* tools to remix Lantern Hop.',
      });
    }
    if (url.startsWith('/cloud-api/games?')) return jsonResponse({ games: [localTemplate], publicationId: localTemplate.templatePublicationId,
      counts: { all: 1, 'genre:platformer': 1 }, total: 1, nextOffset: null });
    if (url.includes('/cloud-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="game"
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
  await flush();
  await flush();

  // Filter to Platformer so the local template is immediately visible and click Remix
  const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
    .find(tab => tab.textContent?.includes('Platformer'))!;
  await act(async () => platformerTab.click());
  await flush();

  const localRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
  expect(localRemixBtn).toBeTruthy();
  await act(async () => localRemixBtn.click());
  await flush();
  expect(remixEndpointCalls).toBe(0);
  {
    localTemplate.templatePublicationId = nextGamePublication;
    const all = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')].find(tab => tab.textContent?.includes('All games'))!;
    await act(async () => all.click());
    await flush();
    expect(container.querySelector('.om-sa-game-tile-remix')?.textContent).toBe('Remix');
    expect(container.querySelector('.om-sa-game-remix-chip')?.textContent).toContain(localTemplate.title);
  }

  // Footer controls stay neutral until the user explicitly chooses overrides
  const topBar = container.querySelector('.om-sa-game-footer-controls')!;
  expect(topBar.querySelectorAll('[data-active]').length).toBe(0);

  // Pick Art style = Pixel art and Screen layout = Portrait as remix overrides
  const styleTrigger = [...topBar.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Art style'))!;
  await act(async () => styleTrigger.click());
  await flush();
  const pixelOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-art-option')].find(b => b.textContent?.includes('Pixel art'))!;
  await act(async () => pixelOption.click());
  await flush();

  const layoutTrigger = topBar.querySelector<HTMLButtonElement>('button[aria-description="Screen layout"]')!;
  await act(async () => layoutTrigger.click());
  await flush();
  const portraitOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Portrait'))!;
  await act(async () => portraitOption.click());
  await flush();

  // Send the editable default prompt and forward explicit overrides in the hidden instructions and context tags.
  const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  expect(sendBtn.disabled).toBe(false);
  await act(async () => { sendBtn.click(); sendBtn.click(); });
  await flush();

  expect(remixEndpointCalls).toBe(1);
  {
    expect(turnBody).toBeNull();
    expect(retryId).toMatch(/^og-first:/);
    await vi.waitFor(() => expect(container.querySelector('.om-sa-user-bubble')?.textContent).toContain('Make a game based on Lantern Hop.'));
    expect(container.textContent).toContain('Creating game project…');
    expect(chatRequestId).toBeUndefined();
    await act(async () => interruptCopy());
    await flush();
    expect(container.querySelector('.om-sa-user-bubble')).toBeNull();
    expect(getComposerEditor().textContent).toBe('Make a game based on Lantern Hop.');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await flush();
    expect(remixEndpointCalls).toBe(2);
    expect(remixRequestBody.requestId).toBe(retryId);
  }
  expect(remixRequestBody).toEqual({ style: 'pixel', orientation: 'portrait', templatePublicationId: publication, requestId: expect.stringMatching(/^og-first:/) });
  expect(turnBody.attachments).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'game-project', id: REMIXED_GAME_ID })]));
  expect(chatRequestId).toBe(remixRequestBody.requestId);
  expect(turnBody?.requestId).toBe(remixRequestBody.requestId);
  expect(turnBody?.text).toBe('Make a game based on Lantern Hop.');
  expect(turnBody?.hiddenInstructions).toContain('Requested remix overrides: Style: Pixel art, Layout: Portrait (9:16).');
  expect(turnBody?.hiddenInstructions).toContain('style=pixel');
  expect(turnBody?.hiddenInstructions).toContain('orientation=portrait 9:16');
  expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('Pixel art');
  expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('9:16');
  expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('Remix · Lantern Hop');
});

it('stages an unpinned template from its tile and viewer before creating a game', async () => {
  const localTemplate = {
    id: 'local-lantern-hop',
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer' as const,
    style: 'illustrated' as const,
    setting: 'fantasy' as const,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape' as const,
    playableAd: false,
    status: 'published' as const,
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  let remixEndpointCalls = 0;
  let chatCreateCalls = 0;

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (method === 'POST' && url.endsWith('/cloud-api/super-agent/chats')) chatCreateCalls++;
    if (url.includes('/cloud-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/cloud-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/cloud-api/games/local-lantern-hop/remix') && method === 'POST') {
      remixEndpointCalls += 1;
      return jsonResponse({}, 201);
    }
    if (url.includes('/cloud-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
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
    await flush();
    await flush();

    // Filter to Platformer so the local template is immediately visible and click Remix
    const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
      .find(tab => tab.textContent?.includes('Platformer'))!;
    await act(async () => platformerTab.click());
    await flush();

    const localRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
    expect(localRemixBtn).toBeTruthy();

    await act(async () => {
      localRemixBtn.click();
    });
    await flush();

    // Must not call /remix or start a chat until the user confirms and clicks Send.
    expect(remixEndpointCalls).toBe(0);
    expect(chatCreateCalls).toBe(0);
    expect(localRemixBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
    const editor = getComposerEditor();
    expect(editor.textContent?.trim()).toBe('Make a game based on Lantern Hop.');
    expect(document.activeElement === editor || editor.contains(document.activeElement)).toBe(true);
    expect(container.querySelector('.om-sa-viewer')).toBeNull();

    // Deselect via the chip remove button, then play the template and click Remix in the viewer feed.
    const removeChipBtn = container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')!;
    await act(async () => removeChipBtn.click());
    await flush();
    expect(container.querySelector('.om-sa-game-remix-chip')).toBeNull();

    await act(async () => {
      const ed = getComposerEditor();
      ed.focus();
      ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(getComposerEditor().textContent?.trim()).toBeTruthy();
    expect(getComposerEditor().textContent?.trim()).not.toBe('Make a game based on Lantern Hop.');

    const templateCover = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover[aria-label="Try game: Lantern Hop"]')!;
    await act(async () => templateCover.click());
    await flush();
    await flush();
    const prevSweep = container.querySelector('.om-sa-template-sweep');
    const viewerRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-viewer .om-gf-rail button[aria-label="Remix"]')!;
    expect(viewerRemixBtn).toBeTruthy();
    await act(async () => {
      viewerRemixBtn.click();
    });
    await flush();
    await flush();

    expect(remixEndpointCalls).toBe(0);
    expect(chatCreateCalls).toBe(0);
    expect(container.querySelectorAll('.om-sa-composer-chips .om-sa-game-remix-chip')).toHaveLength(1);
    expect(container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
    expect(getComposerEditor().textContent?.trim()).toBe('Make a game based on Lantern Hop.');
    const sweeps = container.querySelectorAll('.om-sa-template-sweep');
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]).not.toBe(prevSweep);
    // Flowing glowing border stays active after programmatic focus until the user hovers or activates the composer.
    expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
    expect(container.querySelector('.om-sa-remix-cue')?.textContent).toBe('Describe what to change, or send as is.');
    expect(document.activeElement).toBe(getComposerEditor());
    const dockFrame = container.querySelector<HTMLElement>('.om-sa-dock-frame')!;
    await act(async () => {
      dockFrame.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="composer-remix-glow"]')).toBeNull();
    // Clicking Remix again re-enables the border glow.
    await act(async () => {
      viewerRemixBtn.click();
    });
    await flush();
    expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
    await typeInComposer(getComposerEditor(), ' Make the lantern blue.');
    await act(async () => viewerRemixBtn.click());
    await flush();
    expect(getComposerEditor().textContent).toContain('Make the lantern blue.');
    expect(container.querySelector('.om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
  } finally {
    globalThis.fetch = origFetch;
  }
});

async function sendAfterTemplateRemix(options: { pickPortrait: boolean }) {
  const CHAT_ID = '44444444-4444-4444-4444-444444444444';
  const COPY_ID = '55555555-5555-5555-5555-555555555555';
  const localTemplate = {
    id: 'local-lantern-hop',
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer' as const,
    style: 'pixel' as const,
    setting: 'fantasy' as const,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape' as const,
    playableAd: false,
    status: 'published' as const,
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  const copy: GameCard = {
    ...localTemplate,
    id: COPY_ID,
    source: 'mine',
    status: 'ready',
    remixOf: localTemplate.id,
    playUrl: `/motion-api/games/${COPY_ID}/play/index.html`,
  };
  const fastPathInstruction = `This workspace game ${COPY_ID} is a remix game copied from a complete, playable built-in template (code, assets, cover, controls, and metadata are already in place). Brief: Leap across lantern rooftops at dusk.`;
  const createdChat: SuperAgentChat = {
    id: CHAT_ID,
    title: 'Lantern Hop',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };
  let handoffCalls = 0;
  let createGameCalls = 0;
  const remixBodies: unknown[] = [];
  let createChatBody: any = null;
  let turnBody: any = null;
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/cloud-api/super-agent/chats') && method === 'POST' && !url.includes('/turn')) {
      createChatBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: createdChat });
    }
    if (url.includes(`/cloud-api/super-agent/chats/${CHAT_ID}/turn`) && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url.includes(`/cloud-api/super-agent/chats/${CHAT_ID}`)) return jsonResponse({ conversation: createdChat });
    if (url.includes('/cloud-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/cloud-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/cloud-api/games/local-lantern-hop/remix') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      remixBodies.push(body);
      const id = remixBodies.length === 1 ? COPY_ID : 'fresh-portrait-copy';
      return jsonResponse({ game: { ...copy, ...body, id, status: body.ready ? 'ready' : 'draft' }, agentInstruction: fastPathInstruction.replace(COPY_ID, id) }, 201);
    }
    if (url.endsWith(`/cloud-api/games/${COPY_ID}/handoff`)) {
      handoffCalls += 1;
      return jsonResponse({ gameId: COPY_ID, status: 'ready', agentInstruction: fastPathInstruction });
    }
    if (url.endsWith('/cloud-api/games') && method === 'POST') {
      createGameCalls += 1;
      return jsonResponse({ game: { ...copy, id: 'unexpected-new-game', remixOf: null }, agentInstruction: 'build' }, 201);
    }
    if (url.includes('/cloud-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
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
    await flush();
    await flush();

    const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
      .find(tab => tab.textContent?.includes('Platformer'))!;
    await act(async () => platformerTab.click());
    await flush();
    const remixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
    await act(async () => remixBtn.click());
    await flush();
    await flush();
    expect(container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
    expect(getComposerEditor().textContent?.trim()).toBe('Make a game based on Lantern Hop.');
    expect(remixBodies).toEqual([]);

    if (options.pickPortrait) {
      const topBar = container.querySelector('.om-sa-game-footer-controls')!;
      const layoutTrigger = topBar.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
      await act(async () => layoutTrigger.click());
      await flush();
      const portraitOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Portrait'))!;
      await act(async () => portraitOption.click());
      await flush();
    }

    await typeInComposer(getComposerEditor(), ' Swap the hero for a rubber duck');
    await flush();
    const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flush();
    await flush();

    return { handoffCalls, createGameCalls, remixBodies, createChatBody, turnBody, COPY_ID, fastPathInstruction };
  } finally {
    globalThis.fetch = origFetch;
  }
}

it('materializes the built-in template remix only when the user confirms and sends their edit', async () => {
  const run = await sendAfterTemplateRemix({ pickPortrait: false });
  expect(run.createGameCalls).toBe(0);
  expect(run.remixBodies).toEqual([{ requestId: expect.stringMatching(/^og-first:/) }]);
  expect(run.createChatBody?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: run.COPY_ID });
  expect(run.turnBody?.text).toContain('Swap the hero for a rubber duck');
  expect(run.turnBody?.hiddenInstructions).toContain(run.fastPathInstruction);
  expect(run.turnBody?.hiddenInstructions).toContain('The user wrote custom text in this turn');
});

it('persists layout overrides picked after staging a template remix on the single remix call at send time', async () => {
  const run = await sendAfterTemplateRemix({ pickPortrait: true });
  expect(run.createGameCalls).toBe(0);
  expect(run.handoffCalls).toBe(0);
  expect(run.remixBodies).toEqual([{ orientation: 'portrait', requestId: expect.stringMatching(/^og-first:/) }]);
  expect(run.createChatBody?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: run.COPY_ID });
  expect(run.turnBody?.attachments).toEqual(expect.arrayContaining([expect.objectContaining({ id: run.COPY_ID })]));
  expect(run.turnBody?.hiddenInstructions).toContain('Requested remix overrides: Layout: Portrait (9:16).');
});

it('forwards explicit composer parameter overrides when remixing a local built-in game template', async () => {
  const REMIX_CHAT_ID = '22222222-2222-2222-2222-222222222222';
  const REMIXED_GAME_ID = '33333333-3333-3333-3333-333333333333';
  const localTemplate = {
    id: 'local-lantern-hop',
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer' as const,
    style: 'illustrated' as const,
    setting: 'fantasy' as const,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape' as const,
    playableAd: false,
    status: 'published' as const,
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  let remixEndpointCalls = 0;
  let remixRequestBody: any = null;
  let turnBody: any = null;
  let createChatBody: any = null;
  const createdChat: SuperAgentChat = {
    id: REMIX_CHAT_ID,
    title: 'Remix · Lantern Hop',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/cloud-api/super-agent/chats') && method === 'POST' && !url.includes('/turn')) {
      createChatBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: createdChat });
    }
    if (url.includes(`/cloud-api/super-agent/chats/${REMIX_CHAT_ID}/turn`) && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url.includes(`/cloud-api/super-agent/chats/${REMIX_CHAT_ID}`)) return jsonResponse({ conversation: createdChat });
    if (url.includes('/cloud-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/cloud-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/cloud-api/games/local-lantern-hop/remix') && method === 'POST') {
      remixEndpointCalls += 1;
      remixRequestBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({
        game: {
          ...localTemplate,
          ...remixRequestBody,
          id: REMIXED_GAME_ID,
          source: 'mine',
          status: 'draft',
          remixOf: localTemplate.id,
          playUrl: `/motion-api/games/${REMIXED_GAME_ID}/play/index.html`,
        },
        agentInstruction: 'Use openmotion_game_* tools to remix Lantern Hop.',
      });
    }
    if (url.includes('/cloud-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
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
    await flush();
    await flush();

    // Pick Art style = Pixel art and Screen layout = Portrait in composer before clicking Remix
    const topBar = container.querySelector('.om-sa-game-footer-controls')!;
    const styleTrigger = [...topBar.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Art style'))!;
    await act(async () => styleTrigger.click());
    await flush();
    const pixelOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-art-option')].find(b => b.textContent?.includes('Pixel art'))!;
    await act(async () => pixelOption.click());
    await flush();

    const layoutTrigger = topBar.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
    await act(async () => layoutTrigger.click());
    await flush();
    // The default is already portrait. Pick landscape first to set an explicit portrait override.
    const landscapeOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Landscape'))!;
    await act(async () => landscapeOption.click());
    await flush();
    await act(async () => layoutTrigger.click());
    await flush();
    const portraitOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Portrait'))!;
    await act(async () => portraitOption.click());
    await flush();

    // Filter to Platformer and click Remix -> seeds template into composer so explicit overrides are forwarded on send.
    const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
      .find(tab => tab.textContent?.includes('Platformer'))!;
    await act(async () => platformerTab.click());
    await flush();

    const localRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
    expect(localRemixBtn).toBeTruthy();
    await act(async () => localRemixBtn.click());
    await flush();
    expect(remixEndpointCalls).toBe(0);

    const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => sendBtn.click());
    await flush();

    expect(remixEndpointCalls).toBe(1);
    expect(remixRequestBody).toEqual({ style: 'pixel', orientation: 'portrait', requestId: expect.stringMatching(/^og-first:/) });
    expect(turnBody?.text).toBe('Make a game based on Lantern Hop.');
    expect(turnBody?.hiddenInstructions).toContain('Requested remix overrides: Style: Pixel art, Layout: Portrait (9:16).');
    expect(turnBody?.hiddenInstructions).toContain('style=pixel');
    expect(turnBody?.hiddenInstructions).toContain('orientation=portrait 9:16');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('Pixel art');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('9:16');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('Remix · Lantern Hop');
    // The draft copy already holds the template's files, so the chat opens it for play right away.
    expect(createChatBody?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: REMIXED_GAME_ID });
  } finally {
    globalThis.fetch = origFetch;
  }
});

it('sends built-in template instant-delivery vs in-place-edit inference signals when composer has a seeded template', async () => {
  const REMIXED_GAME_ID = 'remixed-sky-lantern-as-is';
  const localTemplate = {
    id: 'local-sky-lantern-dash',
    title: 'Sky Lantern Dash',
    description: 'Bounce between glowing paper lanterns.',
    controls: 'Tap or press Space to jump between lanterns.',
    genre: 'platformer' as const,
    style: '3d' as const,
    setting: 'fantasy' as const,
    orientation: 'landscape' as const,
    multiplayer: false,
    maxPlayers: 1,
    status: 'published' as const,
    cover: '/games/local-sky-lantern-dash/cover.png',
    playUrl: '/motion-api/games/local-sky-lantern-dash/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
  };
  let turnPayload: any = null;
  let remixRequestBody: any = null;

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.endsWith('/cloud-api/games/local-sky-lantern-dash/remix') && method === 'POST') {
      remixRequestBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({
        game: {
          ...localTemplate,
          id: REMIXED_GAME_ID,
          source: 'mine',
          status: 'draft',
          remixOf: localTemplate.id,
          playUrl: `/motion-api/games/${REMIXED_GAME_ID}/play/index.html`,
        },
        agentInstruction: `This workspace game ${REMIXED_GAME_ID} is a remix game copied from a complete, playable built-in template.`,
      });
    }
    if (url.includes('/cloud-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={null}
            requestedMode="game"
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={[]}
            gameTemplateSeed={{ id: 1, game: localTemplate }}
            agents={[{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }]}
            selection={{ engine: 'codex', model: 'gpt-5', reasoning: 'medium' }}
            permissionMode="auto"
            onRetryLoad={vi.fn()}
            onOpenSidebar={vi.fn()}
            onToggleViewer={vi.fn()}
            onRenameChat={vi.fn()}
            onChangeSelection={vi.fn()}
            onChangePermissionMode={vi.fn()}
            onSend={async (text, meta) => {
              turnPayload = { text, ...meta };
              return true;
            }}
            onStop={vi.fn()}
            onApprove={vi.fn()}
            onAttachmentsChange={vi.fn()}
            onOpenArtifactId={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    await flush();

    const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flush();

    expect(remixRequestBody).toEqual({ requestId: expect.stringMatching(/^og-first:/) });
    expect(turnPayload?.text).toBe('Make a game based on Sky Lantern Dash.');
    expect(turnPayload?.hiddenInstructions).toContain('No template parameters were overridden.');
    expect(turnPayload?.hiddenInstructions).toContain('The user did not write custom modification text in this turn.');
    expect(turnPayload?.hiddenInstructions).toContain('Controls: Tap or press Space to jump between lanterns.');
    expect(turnPayload?.hiddenInstructions).toContain(`opendesign_project_write(action="set_status", studio="game", projectId="${REMIXED_GAME_ID}", status="ready")`);
    expect(turnPayload?.hiddenInstructions).toContain(`opendesign_present(target="artifact", studio="game", projectId="${REMIXED_GAME_ID}")`);
    expect(turnPayload?.hiddenInstructions).not.toContain('Proceed directly to building and testing');
    expect(turnPayload?.hiddenInstructions).not.toContain('Additional user notes:');
  } finally {
    globalThis.fetch = origFetch;
  }
});

it('consumes Cloud deploy requests across viewer remounts and aborts deploy when opening a game fails', async () => {
  let failPatch = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/motion-api/web-publish/')) {
      return new Response(
        JSON.stringify({
          targetKind: 'game',
          targetId: 'community-little-prince',
          projectId: 'community-little-prince',
          accountSignedIn: false,
          accountState: 'signed-out',
          publications: [],
          deployments: [],
          active: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/motion-api/settings/account')) {
      return new Response(JSON.stringify({ state: 'signed-out' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH' && failPatch) {
      return new Response(JSON.stringify({ error: 'Network unavailable' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    return origFetch(input, init);
  }) as any;

  // 1) Deploy once, close viewer (unmounts WebPublishPopover), then Play another game -> popover must NOT auto-open again
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="game"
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
  await flush();
  await flush();

  const deployBtn = container.querySelector('.om-sa-game-tile .om-sa-game-tile-deploy') as HTMLButtonElement;
  expect(deployBtn).toBeTruthy();
  await act(async () => deployBtn.click());
  await flush();
  expect(document.querySelector('.om-web-publish-popover')).toBeTruthy();

  // Close the viewer so WebPublishPopover unmounts
  const closeViewerBtn = container.querySelector('button[aria-label="Close viewer"]') as HTMLButtonElement;
  expect(closeViewerBtn).toBeTruthy();
  await act(async () => closeViewerBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  expect(document.querySelector('.om-web-publish-popover')).toBeNull();

  // Click a masonry game card cover to play -> viewer remounts, but Cloud share popover must stay closed
  const playCover = container.querySelector('.om-sa-game-tile .om-sa-game-tile-cover') as HTMLButtonElement;
  expect(playCover).toBeTruthy();
  await act(async () => playCover.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeTruthy();
  expect(document.querySelector('.om-web-publish-popover')).toBeNull();

  // 2) With an active chat that has game A selected, failing PATCH on Cloud deploy for game B must NOT open game A's popover
  const emptyGameChat: SuperAgentChat = {
    ...sampleChat,
    messages: [],
    artifacts: [
      {
        id: 'game:game-a',
        kind: 'game-project',
        title: 'Game A',
        projectId: 'game-a',
        url: '/motion-api/games/game-a/play/index.html',
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    activeArtifactId: 'game:game-a',
  };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ conversation: emptyGameChat }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return prevFetch(input, init);
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          requestedMode="game"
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
  await flush();
  await flush();

  failPatch = true;
  const deployGameBBtn = container.querySelector('.om-sa-game-tile .om-sa-game-tile-deploy') as HTMLButtonElement;
  expect(deployGameBBtn).toBeTruthy();
  await act(async () => deployGameBBtn.click());
  await flush();
  expect(document.querySelector('.om-web-publish-popover')).toBeNull();
});

it('keeps Skill handoff instructions out of visible user messages and renders human-readable approval cards with collapsed technical details', async () => {
  let turnBody: any = null;
  let approveBody: any = null;
  const APPROVAL_CHAT_ID = '66666666-6666-4666-8666-666666666666';
  const rawScriptDetail = JSON.stringify({
    command: 'python3 - <<\'OPENMOTION_SCORE\'\nfrom pathlib import Path\ndestination = Path("欢快背景音乐.wav")\nOPENMOTION_SCORE',
    availableDecisions: ['accept', 'cancel'],
  }, null, 2);

  let currentChat: SuperAgentChat = {
    id: APPROVAL_CHAT_ID,
    title: '2024小游戏',
    intent: 'game',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0, workflows: 0, models: 0, games: 0 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${APPROVAL_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${APPROVAL_CHAT_ID}/turn` && method === 'POST') {
      turnBody = JSON.parse(String(init?.body || '{}'));
      currentChat = {
        ...currentChat,
        state: 'waiting',
        messages: [
          {
            id: 'msg-u1',
            role: 'user',
            text: turnBody.text,
            createdAt: 2001,
            attachments: turnBody.attachments,
            contextTags: turnBody.contextTags,
          },
        ],
        approvals: [
          {
            id: 'appr-audio-1',
            kind: 'command',
            title: 'Command approval',
            detail: rawScriptDetail,
          },
        ],
      };
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${APPROVAL_CHAT_ID}/approve` && method === 'POST') {
      approveBody = JSON.parse(String(init?.body || '{}'));
      currentChat = {
        ...currentChat,
        state: 'idle',
        permissionMode: approveBody.alwaysAllow ? 'auto' : currentChat.permissionMode,
        approvals: [],
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  queueSuperAgentHandoff(buildSuperAgentHandoff(
    { kind: 'game-project', id: 'game-2024', title: '我想做一个2024小游戏', genre: 'casual' },
    {
      prompt: '我想做一个2024小游戏',
      hiddenInstructions: 'Use the openmotion-game Skill to build game game-2024. Read openmotion://workflow/game/start.',
      contextTags: [
        { kind: 'mode', label: 'Game', icon: 'gamepad-line', tone: 'agent' },
        { kind: 'param', label: 'Casual' },
        { kind: 'param', label: '9:16' },
        { kind: 'param', label: 'Single player' },
      ],
      locale: 'zh-CN',
      autoSend: true,
      newChat: true,
    },
  ));

  await renderNewConversation(null, vi.fn());
  await flush();

  // Hidden Skill instructions go to the backend turn payload, never into the visible user bubble
  expect(turnBody?.text).toBe('我想做一个2024小游戏');
  expect(turnBody?.hiddenInstructions).toContain('openmotion-game Skill');
  const userBubble = container.querySelector('.om-sa-user-bubble');
  expect(userBubble?.textContent).toContain('我想做一个2024小游戏');
  expect(userBubble?.textContent).not.toContain('openmotion-game Skill');
  expect(userBubble?.textContent).not.toContain('openmotion://workflow/game/start');

  // Backend still receives contextTags for chat presentation, while the user bubble stays clean without metadata pills or draft game chips
  expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toEqual(['Game', 'Casual', '9:16', 'Single player']);
  expect(container.querySelectorAll('.om-sa-context-tag').length).toBe(0);
  expect(container.querySelector('.om-sa-message[data-role="user"] .om-sa-msg-attachments')).toBeNull();

  // Approval card renders plain-language summary + target chip, with technical details collapsed by default
  const approvalCard = container.querySelector('.om-sa-approval')!;
  expect(approvalCard).toBeTruthy();
  expect(approvalCard.querySelector('.om-sa-approval-title')?.textContent).toBe('Create audio file');
  expect(approvalCard.querySelector('.om-sa-approval-target')?.textContent).toBe('欢快背景音乐.wav');
  expect(approvalCard.querySelector('.om-sa-approval-summary')?.textContent).toContain('欢快背景音乐.wav');
  const detailsEl = approvalCard.querySelector('details.om-sa-approval-details') as HTMLDetailsElement;
  expect(detailsEl).toBeTruthy();
  expect(detailsEl.open).toBe(false);
  expect(detailsEl.querySelector('.om-sa-approval-pre')?.textContent).not.toContain('availableDecisions');

  // Clicking "Always allow" sends alwaysAllow: true and clears the card
  const alwaysAllowBtn = [...approvalCard.querySelectorAll('button')].find(
    b => b.textContent?.trim() === 'Always allow',
  ) as HTMLButtonElement;
  expect(alwaysAllowBtn).toBeTruthy();
  await act(async () => alwaysAllowBtn.click());
  await flush();
  expect(approveBody).toEqual({
    approvalId: 'appr-audio-1',
    accepted: true,
    alwaysAllow: true,
  });
  expect(container.querySelector('.om-sa-approval')).toBeNull();
});

it('FilesChangedCard renders collapsible folder tree, inline diff/image preview, and Open in Code Viewer', async () => {
  const onCopyText = vi.fn();
  const onOpenChangedFile = vi.fn();
  const treeChat: SuperAgentChat = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Action Shooter',
    intent: 'game',
    engine: 'antigravity',
    permissionMode: 'auto',
    projectDir: '/tmp/workspace/games/game-9',
    projectKind: 'game',
    createdAt: 1000,
    updatedAt: 4500,
    state: 'idle',
    artifacts: [
      {
        id: 'game:game-9',
        kind: 'game-project',
        title: 'Action Shooter',
        projectId: 'game-9',
        createdAt: 2000,
        updatedAt: 3000,
      },
    ],
    turnChangedFiles: {
      u1: [
        { action: 'create', path: 'design/plan.md', addedLines: 4, diffPreview: '+# Plan', artifactId: 'game:game-9' },
        { action: 'create', path: 'design/assets.csv', addedLines: 2, diffPreview: '+name,type', artifactId: 'game:game-9' },
        { action: 'create', path: 'design/verification.md', addedLines: 3, diffPreview: '+# Verified', artifactId: 'game:game-9' },
        { action: 'create', path: 'assets/icon.svg', addedLines: 1, diffPreview: '+<svg/>', artifactId: 'game:game-9', previewUrl: '/motion-api/games/game-9/play/assets/icon.svg' },
        { action: 'create', path: 'assets/cover.png', binary: true, sizeBytes: 12400, artifactId: 'game:game-9', previewUrl: '/motion-api/games/game-9/play/assets/cover.png' },
        { action: 'create', path: 'index.html', addedLines: 10, diffPreview: '+<!doctype html>', artifactId: 'game:game-9' },
        { action: 'create', path: 'style.css', addedLines: 8, diffPreview: '+body { margin: 0; }', artifactId: 'game:game-9' },
        { action: 'edit', path: 'client.js', addedLines: 5, removedLines: 1, diffPreview: '-old()\n+new()', artifactId: 'game:game-9' },
        { action: 'create', path: 'logic.js', addedLines: 12, diffPreview: '+export const meta = {};', artifactId: 'game:game-9' },
      ],
    },
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Build action game', createdAt: 1000 },
      { id: 'a1', role: 'assistant', text: 'Done.', createdAt: 4000, status: 'completed' },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={treeChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={vi.fn()}
          onOpenChangedFile={onOpenChangedFile}
          onPreviewAttachment={vi.fn()}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const card = container.querySelector('.om-sa-files-changed')!;
  expect(card.textContent).toContain('Files changed (9)');
  expect(card.textContent).toContain('+45');
  expect(card.textContent).toContain('-1');
  // Creative game turns collapse changed files by default above the deliverable card
  expect(card.querySelector('.om-sa-files-changed-list')).toBeNull();
  const initialExpandBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-changed-head-btn')!;
  await act(async () => initialExpandBtn.click());
  await flush();

  const folderNames = [...card.querySelectorAll('.om-sa-file-folder-name')].map(el => el.textContent);
  expect(folderNames).toEqual(['assets', 'design']);
  expect(card.textContent).toContain('index.html');
  expect(card.textContent).toContain('cover.png');
  expect(card.textContent).toContain('assets.csv');

  // Collapse all folders via header action, then re-expand
  const collapseAllBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-head-action-btn')!;
  expect(collapseAllBtn.textContent).toContain('Collapse all');
  await act(async () => collapseAllBtn.click());
  await flush();
  expect(card.textContent).not.toContain('cover.png');
  expect(card.textContent).not.toContain('plan.md');
  expect(card.querySelector('.om-sa-files-head-action-btn')?.textContent).toContain('Expand all');

  await act(async () => collapseAllBtn.click());
  await flush();
  expect(card.textContent).toContain('cover.png');

  // Collapse a single folder (assets)
  const assetsFolderBtn = [...card.querySelectorAll<HTMLButtonElement>('.om-sa-file-folder-trigger')].find(
    el => el.textContent?.includes('assets'),
  )!;
  await act(async () => assetsFolderBtn.click());
  await flush();
  expect(card.textContent).not.toContain('cover.png');
  expect(card.textContent).toContain('plan.md');
  await act(async () => assetsFolderBtn.click());
  await flush();

  // Clicking binary image opens inline preview drawer
  const coverBtn = [...card.querySelectorAll<HTMLButtonElement>('.om-sa-file-row-trigger')].find(
    el => el.title === 'assets/cover.png',
  )!;
  await act(async () => coverBtn.click());
  await flush();
  const imgPreview = card.querySelector<HTMLImageElement>('.om-sa-file-preview-img');
  expect(imgPreview?.getAttribute('src')).toBe('/motion-api/games/game-9/play/assets/cover.png');

  // Clicking "Open in Code Viewer" invokes callback with index.html
  const openViewerBtn = [...card.querySelectorAll<HTMLButtonElement>('.om-sa-file-copy-btn')].find(
    btn => btn.getAttribute('aria-label') === 'Open in Code Viewer' && btn.closest('.om-sa-file-change-row')?.textContent?.includes('index.html'),
  )!;
  expect(openViewerBtn).toBeTruthy();
  await act(async () => openViewerBtn.click());
  await flush();
  expect(onOpenChangedFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'index.html', artifactId: 'game:game-9' }));

  // Project directory footer button copies canonical directory
  const dirFootBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-dir-btn')!;
  expect(dirFootBtn.textContent).toContain('/tmp/workspace/games/game-9');
  await act(async () => dirFootBtn.click());
  expect(onCopyText).toHaveBeenCalledWith('/tmp/workspace/games/game-9');

  // Card header toggles full collapse
  const cardHeadBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-changed-head-btn')!;
  await act(async () => cardHeadBtn.click());
  await flush();
  expect(card.querySelector('.om-sa-files-changed-list')).toBeNull();
});

it('SuperAgentWorkspace shows task project directory in header and opens changed file in Code Viewer', async () => {
  const GAME_TREE_CHAT_ID = '22222222-2222-4222-8222-222222222222';
  const chatPayload: SuperAgentChat = {
    id: GAME_TREE_CHAT_ID,
    title: 'Neon Runner',
    intent: 'game',
    engine: 'antigravity',
    permissionMode: 'auto',
    projectDir: '/tmp/data/games/game-neon-1',
    projectKind: 'game',
    createdAt: 1000,
    updatedAt: 5000,
    state: 'idle',
    artifacts: [
      {
        id: 'game:game-neon-1',
        kind: 'game-project',
        title: 'Neon Runner',
        projectId: 'game-neon-1',
        url: '/motion-api/games/game-neon-1/play/index.html',
        revision: 'rev-1',
        createdAt: 2000,
        updatedAt: 3000,
      },
    ],
    activeArtifactId: 'game:game-neon-1',
    turnChangedFiles: {
      u1: [
        { action: 'create', path: 'index.html', addedLines: 5, diffPreview: '+<!doctype html>', artifactId: 'game:game-neon-1' },
        { action: 'create', path: 'style.css', addedLines: 3, diffPreview: '+.hud { color: red; }', artifactId: 'game:game-neon-1' },
      ],
    },
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Create Neon Runner', createdAt: 1000 },
      { id: 'a1', role: 'assistant', text: 'Ready!', createdAt: 4000, status: 'completed' },
    ],
  };

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'antigravity', label: 'Antigravity', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({ localDirectAvailable: true, defaultRuntimeId: 'local:direct', runtimes: [] });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0, workflows: 0, models: 0, games: 1 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      return json({ conversations: [{ ...chatPayload, artifactCount: 1, messageCount: 2 }] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_TREE_CHAT_ID}`) {
      return json({ conversation: chatPayload });
    }
    if (url.includes('/cloud-api/games/catalog')) {
      return json({ games: [{ id: 'game-neon-1', title: 'Neon Runner', status: 'ready', source: 'mine', genre: 'arcade', multiplayer: false }] });
    }
    if (url.includes('/cloud-api/games/game-neon-1/files')) {
      return json({ files: [{ path: 'index.html', bytes: 64 }, { path: 'style.css', bytes: 42 }] });
    }
    if (url.includes('/motion-api/games/game-neon-1/play/style.css')) {
      return new Response('.hud { color: red; }', { status: 200, headers: { 'Content-Type': 'text/css' } });
    }
    if (url.includes('/motion-api/games/game-neon-1/play/index.html')) {
      return new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={GAME_TREE_CHAT_ID}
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
  await flush();
  await flush();

  const dirHeaderBtn = container.querySelector<HTMLButtonElement>('.om-sa-head-dir-btn')!;
  expect(dirHeaderBtn).toBeTruthy();
  expect(dirHeaderBtn.textContent).toContain('games/game-neon-1');
  await act(async () => dirHeaderBtn.click());
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith('/tmp/data/games/game-neon-1');

  // Expand collapsed changed-files summary on creative game turn, then click Open in Code Viewer on style.css
  const filesHeadBtn = container.querySelector<HTMLButtonElement>('.om-sa-files-changed-head-btn')!;
  expect(filesHeadBtn.getAttribute('aria-expanded')).toBe('false');
  await act(async () => filesHeadBtn.click());
  await flush();

  const openStyleBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-file-copy-btn')].find(
    btn => btn.getAttribute('aria-label') === 'Open in Code Viewer' && btn.closest('.om-sa-file-change-row')?.textContent?.includes('style.css'),
  )!;
  expect(openStyleBtn).toBeTruthy();
  await act(async () => openStyleBtn.click());
  await flush();
  await flush();
  await flush();

  const selectedTab = [...container.querySelectorAll<HTMLElement>('.om-sa-code-file-row')].find(
    el => el.getAttribute('aria-selected') === 'true',
  );
  expect(selectedTab?.textContent).toContain('style.css');
  expect(container.textContent).toContain('.hud { color: red; }');
});

function setupDesignStudioMocks({ assetLoadFailures = 0, extraVideoAssets = 0, assetPageFailures = 0, failFirstTurn = false } = {}) {
  const createdChats: any[] = [];
  const turnBodies: any[] = [];
  let chatCounter = 0;

  const designItems = [
    {
      id: 'tpl-proto-1',
      kind: 'design-template',
      title: 'Fintech Interactive Landing',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: '/motion-api/design/catalog/templates/tpl-proto-1/preview/index.html',
      tags: ['saas', 'landing'],
    },
    {
      id: 'tpl-mobile-1',
      kind: 'design-template',
      title: 'Fitness Tracker App',
      subtitle: 'mobile-app',
      scenario: 'mobile-app',
      previewUrl: '/motion-api/design/catalog/templates/tpl-mobile-1/preview/index.html',
      tags: ['mobile', 'health'],
    },
    {
      id: 'tpl-deck-1',
      kind: 'design-template',
      title: 'Series A Pitch Deck',
      subtitle: 'deck',
      scenario: 'deck',
      previewUrl: '/motion-api/design/catalog/templates/tpl-deck-1/preview/index.html',
      tags: ['pitch', 'slides'],
    },
    {
      id: 'tpl-doc-1',
      kind: 'design-template',
      title: 'Executive Finance Report',
      subtitle: 'document',
      scenario: 'document',
      previewUrl: '/motion-api/design/catalog/templates/tpl-doc-1/preview/index.html',
      tags: ['report', 'a4'],
    },
    {
      id: 'tpl-clone-1',
      kind: 'design-template',
      title: 'Developer Docs Clone',
      subtitle: 'web-clone',
      scenario: 'web-clone',
      previewUrl: '/motion-api/design/catalog/templates/tpl-clone-1/preview/index.html',
      tags: ['docs', 'clone'],
    },
    {
      id: 'tpl-live-1',
      kind: 'design-template',
      title: 'Live Sales Telemetry',
      subtitle: 'live-artifact',
      scenario: 'live-artifact',
      previewUrl: '/motion-api/design/catalog/templates/tpl-live-1/preview/index.html',
      tags: ['kpi', 'data'],
    },
    {
      id: 'tpl-webgl-1',
      kind: 'design-template',
      title: '3D Shader Stage',
      subtitle: 'webgl',
      scenario: 'webgl',
      previewUrl: '/motion-api/design/catalog/templates/tpl-webgl-1/preview/index.html',
      tags: ['shader', '3d'],
    },
  ];
  const designProjects = [
    {
      id: 'dproj-custom-1',
      kind: 'design-project',
      title: 'My Custom Landing',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: '/motion-api/design/raw/dproj-custom-1/index.html',
    },
  ];
  const brandKits = sampleResources.items.filter(item => item.kind === 'brand-kit');
  const designSkills = [
    {
      id: 'design-editorial',
      kind: 'design-skill',
      title: 'Editorial Layout Skill',
      subtitle: 'document',
      scenario: 'document',
    },
  ];
  const assets = [
    {
      id: 'asset-poster-1',
      kind: 'asset',
      title: 'Product Hero Poster',
      subtitle: 'image',
      modality: 'image',
      versionId: 'v1',
      previewUrl: '/motion-api/assets/asset-poster-1/versions/v1/media',
    },
    {
      id: 'asset-clip-1',
      kind: 'asset',
      title: 'Product Video',
      modality: 'video',
      versionId: 'v1',
      previewUrl: '/motion-api/assets/asset-clip-1/versions/v1/file',
    },
    ...Array.from({ length: extraVideoAssets }, (_, index) => ({
      id: `extra-video-${index + 1}`,
      kind: 'asset',
      title: `Extra Video ${index + 1}`,
      modality: 'video',
    })),
  ];

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }],
          },
        ],
      });
    }
    if (url.startsWith('/cloud-api/agent-runtimes')) {
      return json({
        runtimes: [
          {
            id: 'local-direct',
            kind: 'local-direct',
            name: 'This computer',
            status: 'online',
            agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
            runnableAgentIds: ['codex'],
          },
        ],
      });
    }
    if (url === '/motion-api/models/capabilities') {
      return json({
        providers: [{ id: 'openai', ready: true, configured: true }],
        routes: { image: 'openai:gpt-image-1.5' },
      });
    }
    if (url.startsWith('/motion-api/models')) {
      return json({
        models: [
          {
            id: 'openai:gpt-image-1.5',
            provider: 'openai',
            modelId: 'gpt-image-1.5',
            label: 'GPT Image 1.5',
            modality: 'image',
            mode: 'text-to-image',
            source: 'builtin',
            supportsImageReference: true,
          },
        ],
        nextOffset: null,
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      const parsed = new URL(url, 'http://localhost');
      const kind = parsed.searchParams.get('kind');
      if (kind === 'asset' && assetLoadFailures > 0) {
        assetLoadFailures -= 1;
        return json({ error: 'Resource fetch failed' }, 503);
      }
      if (kind === 'asset') {
        const offset = Number(parsed.searchParams.get('offset') ?? 0);
        if (offset && assetPageFailures > 0) {
          assetPageFailures -= 1;
          return json({ error: 'Resource fetch failed' }, 503);
        }
        const modality = parsed.searchParams.get('modality');
        const query = parsed.searchParams.get('query') ?? '';
        const limit = Number(parsed.searchParams.get('limit') ?? 60);
        const matches = assets.filter(asset => (!modality || asset.modality === modality) && asset.title.toLowerCase().includes(query));
        return json({
          counts: sampleResources.counts,
          items: matches.slice(offset, offset + limit),
          assetPage: { total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null },
          generatedAt: Date.now(),
        });
      }
      const items = kind === 'design-template'
        ? designItems
        : kind === 'design-project'
          ? designProjects
          : kind === 'brand-kit'
            ? brandKits
            : kind === 'design-skill'
              ? designSkills
              : [...designItems, ...designProjects, ...brandKits, ...designSkills, ...assets];
      return json({ counts: sampleResources.counts, items, generatedAt: Date.now() });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      chatCounter += 1;
      const chat: SuperAgentChat = {
        id: `dddd0000-0000-0000-0000-00000000000${chatCounter}`,
        title: 'Design Task',
        intent: body.intent ?? 'design',
        engine: 'codex',
        model: 'gpt-5',
        permissionMode: 'on-request',
        createdAt: 1000,
        updatedAt: 1000,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      createdChats.push({ body, chat });
      return json({ conversation: chat });
    }
    const turnMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/([^/]+)/turn$`));
    if (turnMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      if (failFirstTurn && turnBodies.length === 1) return Response.json({ error: 'Try again' }, { status: 503 });
      const found = createdChats.find(c => c.chat.id === turnMatch[1])?.chat ?? { ...sampleChat, id: turnMatch[1], intent: 'design', state: 'running', artifacts: [], approvals: [], messages: [] };
      return json({
        conversation: {
          ...found,
          state: 'running',
          messages: [{ id: 'u-1', role: 'user', text: body.text, createdAt: 2000 }],
        },
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/chats/`)) {
      const id = url.split('/').pop();
      const found = createdChats.find(c => c.chat.id === id)?.chat;
      if (found) return json({ conversation: found });
    }
    return json({});
  }) as any;

  return { createdChats, turnBodies, designItems };
}

it('restores the selected template and inline resources only in the originating studio', async () => {
  setupDesignStudioMocks();
  const visit = async (mode: 'design' | 'motion' | 'game') => {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active chatId={null} requestedMode={mode} requestedDesignModule={mode === 'design' ? 'prototype' : null}
          onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    ));
    await flush();
  };
  await visit('design');
  await typeInComposer(getComposerEditor(), 'Keep the logo.');
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')]
    .find(card => card.textContent?.includes('Fintech Interactive Landing'))!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Attach workspace resources"]')!.click());
  await flush();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[data-source="design-attachments"] [role="option"]')]
    .find(button => button.textContent === 'From asset library')!.click());
  await flush();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[data-composer-submenu] [role="option"]')]
    .find(button => button.textContent?.includes('Product Hero Poster'))!.click());
  await flush();
  const original = getComposerEditor().textContent;
  expect(original).toContain('Product Hero Poster');
  const selected = () => container.querySelector('.om-sa-attachment-chip')?.textContent;
  expect(selected()).toContain('Fintech Interactive Landing');
  await visit('motion');
  expect(getComposerEditor().textContent).toBe('');
  expect(selected()).toBeUndefined();
  await typeInComposer(getComposerEditor(), 'Animate the headphones.');
  await visit('game');
  expect(getComposerEditor().textContent).toBe('');
  await visit('design');
  expect(getComposerEditor().textContent).toBe(original);
  expect(getComposerEditor().querySelector('.om-sa-inline-mention')?.textContent).toContain('Product Hero Poster');
  expect(selected()).toContain('Fintech Interactive Landing');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click());
  await visit('motion');
  expect(getComposerEditor().textContent).toBe('Animate the headphones.');
  await visit('design');
  expect(selected()).toBeUndefined();
});

it('keeps one Design Studio template selected and uses only the latest pick on Send', async () => {
  const { designItems, turnBodies } = setupDesignStudioMocks();
  designItems.push(
    { ...designItems[0], id: 'soft', title: 'Soft' },
    { ...designItems[0], id: 'editorial', title: 'Editorial' },
  );
  const create = vi.spyOn(designClient, 'createProject').mockResolvedValue({
    project: { id: 'site', scenario: 'prototype', title: 'Site', entry: 'index.html', revision: 'rev-1' },
  } as Awaited<ReturnType<typeof designClient.createProject>>);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active chatId={null} requestedMode="design" requestedDesignModule="prototype"
            onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    const draft = getComposerEditor(container);
    await typeInComposer(draft, 'Keep my logo.');
    const pick = async (title: string) => {
      const card = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')]
        .find(button => button.textContent?.includes(title))!;
      await act(async () => card.click());
      await flush();
    };
    const selected = () => container.querySelectorAll('.om-sa-showcase-card[aria-pressed="true"]');
    const chips = () => [...container.querySelectorAll('.om-sa-attachment-chip')].map(chip => chip.textContent);
    await pick('Fintech Interactive Landing');
    await pick('Soft');
    expect(selected()).toHaveLength(1);
    expect(selected()[0].textContent).toContain('Soft');
    expect(chips()).toEqual(['Soft']);
    await pick('Soft');
    expect(selected()).toHaveLength(0);
    expect(chips()).toEqual([]);
    await pick('Editorial');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click());
    expect(selected()).toHaveLength(0);
    await pick('Soft');
    const mention = async (category: string, title: string) => {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Attach workspace resources"]')!.click());
      await flush();
      const entry = [...document.querySelectorAll<HTMLButtonElement>('[data-source="design-attachments"] [role="option"]')]
        .find(button => button.textContent === category)!;
      await act(async () => entry.click());
      await flush();
      const row = [...document.querySelectorAll<HTMLButtonElement>('[data-composer-submenu] [role="option"]')]
        .find(button => button.textContent?.includes(title))!;
      await act(async () => row.click());
      await flush();
    };
    await mention('From asset library', 'Product Hero Poster');
    await mention('Templates', 'Fintech Interactive Landing');
    expect(selected()).toHaveLength(1);
    expect(selected()[0].textContent).toContain('Fintech Interactive Landing');
    expect(draft.textContent).toContain('Fintech Interactive Landing');
    await pick('Editorial');
    expect(chips()).toEqual(['Editorial']);
    expect(draft.textContent).toContain('Keep my logo.');
    expect(draft.textContent).not.toContain('Fintech Interactive Landing');
    expect(draft.querySelector('.om-sa-inline-mention')?.textContent).toContain('Product Hero Poster');
    expect(create).not.toHaveBeenCalled();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await flush();
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ templateId: 'editorial' }));
    expect(turnBodies[0].attachments).toContainEqual(expect.objectContaining({ id: 'asset-poster-1' }));
    expect(turnBodies[0].attachments.filter((item: { kind: string }) => item.kind === 'design-template'))
      .toEqual([expect.objectContaining({ id: 'editorial' })]);
  } finally {
    create.mockRestore();
  }
});

function expectDesignLandingModule(label: string) {
  const deckCards = [...container.querySelectorAll('.om-sa-design-deck-card')];
  const isPrimaryDeckModule = deckCards.some(el => el.textContent?.trim() === label);
  if (isPrimaryDeckModule) {
    const selected = container.querySelectorAll('.om-sa-design-deck-card[aria-pressed="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent?.trim()).toBe(label);
  } else {
    const activeTab = container.querySelector('.om-sa-showcase-tab[aria-selected="true"]');
    expect(activeTab?.textContent?.trim()).toContain(label);
  }
  expect(container.querySelector('.om-sa-composer .om-sa-design-inner-head')).toBeNull();
  expect(container.querySelector('.om-sa-showcase-bar input[aria-label="Filter templates…"]')).toBeTruthy();
  expect(container.querySelector('.om-sa-showcase-bar .om-sa-showcase-more')).toBeNull();
}

it('enters Design Studio from starter card with all modules, floating option pills, synchronized showcase tabs, and search filtering', async () => {
  setupDesignStudioMocks({ assetLoadFailures: 1 });
  const flushMore = async () => {
    await flush();
    await flush();
  };

  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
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
    await flushMore();

    const designCard = [...container.querySelectorAll('.om-sa-starter-card')].find(
      b => b.textContent?.includes('Design Studio'),
    ) as HTMLButtonElement;
    expect(designCard).toBeTruthy();
    const homePicker = container.querySelector<HTMLButtonElement>('.om-sa-composer-send .om-sa-model-trigger')!;
    expect(container.querySelector('.om-sa-composer-tools .om-sa-model-trigger')).toBeNull();
    await act(async () => homePicker.click());
    const model = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row-main')].find(row => row.textContent?.includes('GPT-5'))!;
    await act(async () => model.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-model-thinking-option')!.click());
    expect(homePicker.title).toBe('Codex · GPT-5');
    expect(homePicker.hasAttribute('data-compact')).toBe(true);
    await act(async () => designCard.click());
    await flushMore();

    // Top 5 Design Studio modules lead the landing tab row without changing the default selection.
    expect(container.textContent).toContain('Design anything, from visuals to live HTML');
    const moduleLabels = [...container.querySelectorAll('.om-sa-design-module-card')].map(el => el.textContent?.trim());
    expect(moduleLabels).toEqual([
      'Prototype',
      'Image design',
      'Mobile App',
      'Slide deck',
      'Poster',
    ]);

    // Default Design Studio entry highlights Image design with integrated image controls
    expectDesignLandingModule('Image design');
    const agentPicker = container.querySelector<HTMLButtonElement>('.om-sa-composer-send .om-sa-model-trigger')!;
    expect(agentPicker.title).toBe('Codex · GPT-5');
    expect(agentPicker.hasAttribute('data-compact')).toBe(true);
    expect(agentPicker.querySelector('.om-sa-status-dot[data-ready]')).toBeTruthy();
    expect(agentPicker.getAttribute('aria-label')).toContain('GPT-5');
    expect(agentPicker.textContent).toBe('GPT-5');
    expect(container.querySelector('.om-sa-composer-tools .om-sa-model-trigger')).toBeNull();
    const footerControls = container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
    expect(footerControls).toBeTruthy();
    expect(footerControls.textContent).toContain('Text to image');
    expect(footerControls.textContent).toContain('GPT Image 1.5');
    expect(footerControls.textContent).not.toContain('Options');
    expect(container.querySelector('.om-sa-prompt-starters')).toBeNull();
    expect(container.querySelector('.om-sa-composer .om-sa-inspire-btn')).toBeNull();
    expect(getComposerEditor().getAttribute('data-placeholder')).toContain('wireless speaker');
    expect(container.querySelector('.om-sa-example-hint')?.textContent).toContain('Tab');
    expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All image scenes');

    const draft = getComposerEditor();
    await typeInComposer(draft, 'Use the existing palette.');
    expect(draft.querySelector('p:first-child')?.textContent).toBe('Use the existing palette.');

    const imageTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')];
    const brandTab = imageTabs.find(tab => tab.textContent?.startsWith('Brand Kits'))!;
    const assetTab = imageTabs.find(tab => tab.textContent?.startsWith('Workspace Assets'))!;
    const badge = (tab: HTMLButtonElement) => tab.querySelector('.om-sa-tab-count')?.textContent;
    expect(badge(brandTab)).toBe('1');
    expect(badge(assetTab)).toBeUndefined();
    await act(async () => assetTab.click());
    const imageGrid = container.querySelector('.om-sa-showcase-grid')!;
    expect(imageGrid.textContent).toContain('Could not load workspace resources');
    const retry = [...imageGrid.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Retry')!;
    await act(async () => retry.click());
    await flushMore();
    expect(badge(assetTab)).toBe('1');
    expect(imageGrid.textContent).toContain('Product Hero Poster');
    expect(imageGrid.textContent).not.toContain('Product Video');

    const imageSearch = container.querySelector<HTMLInputElement>('input[aria-label="Filter templates…"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(imageSearch, 'Vercel');
      imageSearch.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(() => expect(badge(assetTab)).toBe('0'));
    expect(badge(brandTab)).toBe('1');
    expect(imageGrid.textContent).toContain('No matching resources found');
    await act(async () => brandTab.click());
    expect(imageGrid.textContent).toContain('Vercel');

    // Prototype updates the footer controls and filters the template gallery.
    const protoCard = [...container.querySelectorAll('.om-sa-design-module-card')].find(
      el => el.textContent?.trim() === 'Prototype',
    ) as HTMLButtonElement;
    await act(async () => protoCard.click());
    await flushMore();

    expectDesignLandingModule('Prototype');
    expect(container.querySelector('.om-sa-composer-send .om-sa-model-trigger')).toBe(agentPicker);
    expect(container.querySelectorAll('.om-sa-composer .om-sa-model-trigger')).toHaveLength(1);
    expect(container.querySelector('.om-sa-prompt-starters')).toBeNull();
    expect(getComposerEditor(container).getAttribute('data-placeholder')).toContain('AI product landing page');
    const htmlFooter = container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
    expect(htmlFooter.textContent).not.toContain('Responsive');
    expect(htmlFooter.textContent).toContain('Style & Theme');
    expect(htmlFooter.textContent).not.toContain('Options');
    expect(container.textContent).toContain('Fintech Interactive Landing');
    expect(container.textContent).not.toContain('3D Shader Stage');
    expect(container.querySelector('.om-sa-showcase-iframe-wrap .om-design-card-thumb iframe')?.getAttribute('src')).toContain('?thumb=1');

    // WebGL updates the footer, placeholder, quick ideas, and showcase cards via the showcase filter tab.
    const webglTab = [...container.querySelectorAll('.om-sa-showcase-tab')].find(
      el => el.textContent?.trim().startsWith('WebGL'),
    ) as HTMLButtonElement;
    await act(async () => webglTab.click());
    await flushMore();

    expectDesignLandingModule('WebGL');
    expect(container.querySelector('.om-sa-composer .om-sa-design-footer-controls')?.textContent).toContain('Particle field · Pointer');
    expect(getComposerEditor(container).getAttribute('data-placeholder')).toContain('WebGL');
    expect(container.textContent).toContain('3D Shader Stage');
    expect(container.textContent).not.toContain('Fintech Interactive Landing');

    // Switching back to All templates and filtering by search input narrows visible items
    const allTab = [...container.querySelectorAll('.om-sa-showcase-tab')].find(
      el => el.textContent?.includes('All templates'),
    ) as HTMLButtonElement;
    await act(async () => allTab.click());
    await flushMore();

    const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="Filter templates…"]')!;
    expect(searchInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(searchInput, 'Sales Telemetry');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(container.textContent).toContain('Live Sales Telemetry');
    expect(container.textContent).not.toContain('3D Shader Stage');
  } finally {
    vi.unstubAllGlobals();
  }
});

function expectDesignParameterChoices(panel: Element) {
  expect(panel.classList.contains('om-parameter-popover')).toBe(true);
  const choices = panel.querySelectorAll('.om-sa-popover-pills');
  expect(choices.length).toBeGreaterThan(0);
  for (const group of choices) {
    expect(group.classList.contains('om-parameter-choices')).toBe(true);
    expect(group.querySelector('button[aria-pressed]')).not.toBeNull();
  }
}

it('switches Design modules from the deck and updates the footer without a duplicate module picker', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          requestedDesignModule="prototype"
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
  await flushMore();

  const footerControls = () => container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
  const pickModule = async (label: string) => {
    const deckCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-deck-card')]
      .find(button => button.textContent?.trim() === label);
    if (deckCard) {
      await act(async () => deckCard.click());
      await flushMore();
      expectDesignLandingModule(label);
    } else {
      const filterTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')]
        .find(button => button.textContent?.trim().startsWith(label));
      expect(filterTab).toBeTruthy();
      await act(async () => filterTab!.click());
      await flushMore();
    }
    expect(footerControls().textContent).not.toContain('Options');
    expect(footerControls().textContent).not.toContain('Reference URL');
  };
  expectDesignLandingModule('Prototype');

  const footerLabels = () => [...footerControls().querySelectorAll('button')].map(button => button.textContent);
  expect(footerLabels()).toEqual(['Style & Theme', 'Design system']);
  const attach = container.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!;
  await act(async () => attach.click());
  await flushMore();
  const actions = () => [...document.querySelectorAll<HTMLButtonElement>('[data-source="design-attachments"] [role="option"]')];
  expect(actions().map(el => el.textContent)).toEqual(['Local upload', 'From asset library', 'Reference other projects', 'Skills & Workflows', 'Templates']);
  await act(async () => actions()[1].click());
  await flushMore();
  const asset = document.querySelector<HTMLButtonElement>('[data-composer-submenu][data-source="asset"] [role="option"]')!;
  expect(asset.textContent).toContain('Product Hero Poster');
  await act(async () => asset.click());
  await flushMore();
  expect(container.querySelector('.om-sa-inline-mention[data-kind="asset"]')?.textContent).toContain('Product Hero Poster');

  await pickModule('Mobile App');
  expect(footerLabels()).toEqual(['Style & Theme', 'Design system']);

  // Slide deck has its own slide count and density controls.
  await pickModule('Slide deck');
  expect(container.querySelector('.om-sa-composer-send .om-sa-model-trigger')).toBeTruthy();
  expect(getComposerEditor(container).getAttribute('data-placeholder')).toContain('investor pitch deck');
  expect(footerControls().textContent).toContain('Slides');
  expect(footerControls().textContent).not.toContain('Responsive');

  const slidesButton = footerControls().querySelector<HTMLButtonElement>('button')!;
  await act(async () => slidesButton.click());
  await flushMore();
  const slides = document.querySelector<HTMLElement>('.om-sa-mode-popover[aria-label="Slides"]')!;
  expectDesignParameterChoices(slides);
  const counts = slides.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Slide count"] button');
  const densities = slides.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Density"] button');
  const notes = slides.querySelector<HTMLElement>('[role="switch"][aria-label="Speaker notes"]')!;
  expect(counts).toHaveLength(4);
  expect(counts[1].getAttribute('aria-pressed')).toBe('true');
  expect(densities).toHaveLength(3);
  expect(notes.getAttribute('aria-checked')).toBe('true');
  await act(async () => counts[2].click());
  await act(async () => densities[1].click());
  await act(async () => notes.closest('label')!.click());
  expect(slidesButton.textContent).toContain('12-16');
  expect(densities[1].getAttribute('aria-pressed')).toBe('true');
  expect(notes.getAttribute('aria-checked')).toBe('false');
  await act(async () => slidesButton.click());

  // Document -> shows A4 Portrait format pill
  await pickModule('Document');
  expect(footerControls().textContent).toContain('A4 Portrait');
  const documentButton = footerControls().querySelector<HTMLButtonElement>('button')!;
  await act(async () => documentButton.click());
  await flushMore();
  const paper = document.querySelector<HTMLElement>('.om-sa-mode-popover[aria-label="Document"]')!;
  expectDesignParameterChoices(paper);
  expect(paper.querySelector('[role="switch"]')).toBeNull();
  const formats = paper.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Page format"] button');
  expect(formats).toHaveLength(3);
  await act(async () => formats[2].click());
  await act(async () => paper.querySelectorAll<HTMLButtonElement>('[aria-label="Density"] button')[2].click());
  expect(documentButton.textContent).toContain('Visual Report · Detailed');
  await act(async () => documentButton.click());

  await pickModule('Website clone');
  expect(footerLabels()).toEqual(['Clone settings', 'Style & Theme', 'Design system']);

  // Live artifact -> shows KPI Dashboard pill
  await pickModule('Live artifact');
  expect(footerControls().textContent).toContain('KPI Dashboard');
  expect(footerControls().textContent).toContain('Responsive');
  const dashboardButton = footerControls().querySelector<HTMLButtonElement>('button')!;
  await act(async () => dashboardButton.click());
  await flushMore();
  const dashboard = document.querySelector<HTMLElement>('.om-sa-style-settings[aria-label="Viewport & layout"]')!;
  expectDesignParameterChoices(dashboard);
  const views = dashboard.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Data layout"] button');
  const viewports = dashboard.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Viewport"] button');
  expect(views).toHaveLength(3);
  expect(viewports).toHaveLength(4);
  await act(async () => views[1].click());
  await act(async () => viewports[1].click());
  expect(views[1].getAttribute('aria-pressed')).toBe('true');
  expect(viewports[1].getAttribute('aria-pressed')).toBe('true');
  expect(dashboardButton.textContent).toContain('Charts & Filters · Desktop');
  await act(async () => dashboardButton.click());

  await pickModule('WebGL');
  const webglButton = footerControls().querySelector<HTMLButtonElement>('button')!;
  expect(webglButton.hasAttribute('data-active')).toBe(false);
  await act(async () => webglButton.click());
  await flushMore();
  expect(webglButton.hasAttribute('data-active')).toBe(true);
  const webgl = document.querySelector<HTMLElement>('.om-sa-mode-popover[aria-label="Viewport & layout"]')!;
  expectDesignParameterChoices(webgl);
  const choices = (name: string) => webgl.querySelectorAll<HTMLButtonElement>(`[role="group"][aria-label="${name}"] button`);
  expect(['3D scene', 'Interaction', 'Viewport'].map(name => choices(name).length)).toEqual([4, 3, 4]);
  await act(async () => choices('3D scene')[3].click());
  await act(async () => choices('Interaction')[1].click());
  await act(async () => choices('Viewport')[2].click());
  expect(webglButton.textContent).toContain('Interactive hero · Orbit');
  expect(choices('Viewport')[2].getAttribute('aria-pressed')).toBe('true');
  await act(async () => webglButton.click());
  expect(webglButton.hasAttribute('data-active')).toBe(true);
  await pickModule('Prototype');
  expect(footerLabels()).toEqual(['Style & Theme', 'Design system']);
});

it.each([
  ['prototype', 'Prototype'],
  ['mobile-app', 'Mobile App'],
] as const)('groups motion with style and theme in %s and leaves interaction scope to the brief', async (scenario, label) => {
  const { turnBodies } = setupDesignStudioMocks();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          requestedDesignModule={scenario}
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
  await flush();
  await flush();
  expectDesignLandingModule(label);
  const styleButton = container.querySelector<HTMLButtonElement>('.om-sa-design-footer-controls button')!;
  expect(styleButton.textContent).toBe('Style & Theme');
  await act(async () => styleButton.click());
  await flush();
  const panel = document.querySelector('.om-sa-mode-popover[aria-label="Style & Theme"]')!;
  expectDesignParameterChoices(panel);
  expect([...panel.querySelectorAll('.om-sa-popover-label')].map(item => item.textContent)).toEqual([
    'Visual style', 'Theme', 'Motion',
  ]);
  const selectedStyles = () => [...panel.querySelectorAll('.om-sa-popover-pill[data-active][aria-pressed="true"]')]
    .map(button => button.textContent);
  expect(selectedStyles()).toEqual(['Auto', 'Auto', 'Subtle']);
  for (const label of ['Editorial', 'Light & Dark', 'Expressive']) {
    const choice = [...panel.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')]
      .find(button => button.textContent === label)!;
    await act(async () => choice.click());
  }
  expect(selectedStyles()).toEqual(['Editorial', 'Light & Dark', 'Expressive']);
  await act(async () => styleButton.click());

  await typeInComposer(getComposerEditor(container), 'Design a fitness tracker');
  await flush();
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await flush();
  await flush();
  const instructions = turnBodies[0]?.hiddenInstructions;
  expect(instructions).toContain('scenario="' + scenario + '"');
  if (scenario === 'mobile-app') {
    expect(instructions).toContain('Viewport: Mobile');
  } else {
    expect(instructions).not.toMatch(/viewport[:=]/i);
  }
  expect(instructions).toContain('Style: Editorial');
  expect(instructions).toContain('Theme: Light & Dark');
  expect(instructions).toContain('Motion: Expressive');
  expect(instructions).toContain('motion=Expressive');
  expect(instructions).not.toMatch(/scope[:=]|interactive app/i);
});

it('configures rich Image design scene/style/lighting/background options and sends clean visible prompts with hiddenInstructions', async () => {
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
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
  await flushMore();

  // Default Design Studio entry highlights Image design with integrated image controls
  const footerControls = container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
  expectDesignLandingModule('Image design');
  expect(footerControls.textContent).toContain('Text to image');
  expect(footerControls.textContent).toContain('GPT Image 1.5');
  expect(footerControls.textContent).toContain('Standard · x1');
  expect(footerControls.textContent).not.toContain('Options');
  expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All image scenes');

  // Pick Image scene -> Relight
  const sceneTrigger = [...footerControls.querySelectorAll('button')].find(b => b.textContent?.includes('Text to image')) as HTMLButtonElement;
  await act(async () => sceneTrigger.click());
  await flush();
  const relightOption = [...document.querySelectorAll('.om-sa-game-choice-row')].find(
    b => b.querySelector('strong')?.textContent === 'Relight',
  ) as HTMLButtonElement;
  expect(relightOption.closest('.om-parameter-popover [role="listbox"]')).not.toBeNull();
  await act(async () => relightOption.click());
  await flushMore();
  expect(footerControls.textContent).toContain('Relight');

  const [, , moodTrigger] = footerControls.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill');
  expect(moodTrigger.textContent).toBe('Style & Mood');
  await act(async () => moodTrigger.click());
  await flush();
  const mood = document.querySelector('.om-sa-style-settings[aria-label="Style & Mood"]')!;
  expectDesignParameterChoices(mood);
  const selected = () => [...mood.querySelectorAll('[aria-pressed="true"]')].map(el => el.textContent);
  expect([...mood.querySelectorAll('[role="group"]')].map(el => el.getAttribute('aria-label'))).toEqual([
    'Visual style', 'Lighting', 'Background',
  ]);
  expect(selected()).toEqual(['Auto', 'Auto', 'Auto']);
  for (const label of ['Editorial', 'Neon', 'Transparent']) {
    const pill = [...mood.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === label)!;
    await act(async () => pill.click());
    await flush();
  }
  expect(selected()).toEqual(['Editorial', 'Neon', 'Transparent']);
  expect(moodTrigger.textContent).toBe('Editorial · Neon');
  await act(async () => moodTrigger.click());
  await flush();
  expect(document.querySelector('.om-sa-style-settings')).toBeNull();
  const attach = container.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!;
  await act(async () => attach.click());
  await flush();
  const actions = document.querySelectorAll('.om-sa-mention-menu[data-source="design-attachments"] [role="option"] strong');
  expect([...actions].map(el => el.textContent)).toEqual(['Local upload', 'From asset library', 'Reference other projects', 'Skills & Workflows', 'Templates']);
  await act(async () => attach.click());
  await flush();

  await typeInComposer(getComposerEditor(container), 'Neon product hero artwork');
  await flush();
  const sendBtn = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
  await act(async () => sendBtn.click());
  await flushMore();

  expect(createdChats[0]?.body?.intent).toBe('design');
  expect(turnBodies[0]?.mode).toBe('design');
  expect(turnBodies[0]?.text).toBe('Neon product hero artwork');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Mode: Design Studio · Image Artwork');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Scene: Relight');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Style: Editorial');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Lighting: Neon');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Background: Transparent');
  expect(turnBodies[0]?.hiddenInstructions).toContain('opendesign_capability_run');
  expect(container.querySelector('.om-sa-user-bubble')?.textContent).toBe('Neon product hero artwork');
});

it.each(['mobile-app', 'deck', 'live-artifact', 'prototype', 'document', 'webgl'] as const)(
  'keeps the saved Website clone URL out of %s instructions',
  designScenario => {
    const mode = SUPER_AGENT_MODES.find(item => item.id === 'design')!;
    const options = {
      ...DEFAULT_MODE_COMPOSER_OPTIONS,
      designFormat: 'html' as const,
      designScenario,
      webReferenceUrl: 'https://example.org/clone-only',
    };
    expect(formatModePromptPrefix(mode, options, [])).not.toContain(options.webReferenceUrl);
    expect(buildDesignHiddenDirective(options)).not.toContain(options.webReferenceUrl);
  },
);

async function renderWebsiteClone() {
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          requestedDesignModule="web-clone"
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
  await flushMore();

  const cloneButton = container.querySelector<HTMLButtonElement>('.om-sa-design-footer-controls button')!;
  expect(cloneButton.textContent).toBe('Clone settings');
  await act(async () => cloneButton.click());
  await flush();
  const panel = () => document.querySelector<HTMLElement>('.om-sa-style-settings[aria-label="Clone settings"]')!;
  expectDesignParameterChoices(panel());
  const urlInput = () => panel().querySelector<HTMLInputElement>('input[aria-label="Reference website URL"]')!;
  const setUrl = async (value: string) => {
    await act(async () => {
      const input = urlInput();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const urlButton = () => panel().querySelector<HTMLButtonElement>('.om-sa-mode-url-row button');
  const send = () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  return { createdChats, turnBodies, flushMore, cloneButton, panel, urlInput, setUrl, urlButton, send };
}

it('enables sending as the Website clone URL changes without requiring Apply or a prompt', async () => {
  const { turnBodies, flushMore, cloneButton, panel, urlInput, setUrl, urlButton, send } = await renderWebsiteClone();
  expect(urlButton()).toBeNull();
  expect(send().disabled).toBe(true);
  await setUrl('example.com/store');
  expect(urlButton()?.textContent).toBe('Clear');
  expect(send().disabled).toBe(false);
  await setUrl('not a website');
  expect(urlInput().getAttribute('aria-invalid')).toBe('true');
  expect(send().disabled).toBe(true);
  expect(cloneButton.textContent).toBe('Clone settings');
  const reference = 'https://example.org/store?view=grid#sale';
  await setUrl(reference);
  expect(urlInput().hasAttribute('aria-invalid')).toBe(false);
  expect(send().disabled).toBe(false);
  expect(getComposerEditor(container).getAttribute('data-placeholder')).toContain('(optional)');
  await act(async () => cloneButton.click());

  const switchModule = async (label: string) => {
    const card = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-deck-card')]
      .find(button => button.textContent?.trim() === label)
      ?? [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')]
        .find(button => button.textContent?.trim().startsWith(label))!;
    await act(async () => card.click());
    await flushMore();
  };
  await switchModule('Prototype');
  expect(send().disabled).toBe(true);
  await switchModule('Website clone');
  expect(send().disabled).toBe(false);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-design-footer-controls button')!.click());
  await flush();
  expect(urlInput().value).toBe(reference);
  const groups = panel().querySelectorAll('[role="group"]');
  await act(async () => groups[0].querySelectorAll<HTMLButtonElement>('button')[1].click());
  await act(async () => groups[1].querySelectorAll<HTMLButtonElement>('button')[2].click());
  expect(turnBodies).toHaveLength(0);
  await act(async () => send().click());
  await flushMore();
  expect(turnBodies).toHaveLength(1);
  expect(turnBodies[0]?.text).toBe(reference);
  expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="web-clone"');
  expect(turnBodies[0]?.hiddenInstructions).not.toContain('example.com/store');
  expect(turnBodies[0]?.hiddenInstructions).toContain(reference);
  expect(turnBodies[0]?.hiddenInstructions).toContain('Rebuild: Brand remix');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Viewport: Tablet');
  expect(container.querySelector('.om-sa-user-bubble')?.textContent).toBe(reference);
});

it('still sends a Website clone prompt after clearing the reference URL', async () => {
  const { turnBodies, flushMore, cloneButton, setUrl, urlButton, send } = await renderWebsiteClone();
  await setUrl('example.com/store');
  expect(send().disabled).toBe(false);
  await setUrl('');
  expect(send().disabled).toBe(true);
  await setUrl('example.com/store');
  await act(async () => urlButton()!.click());
  expect(send().disabled).toBe(true);
  expect(urlButton()).toBeNull();
  await act(async () => cloneButton.click());
  const prompt = 'Rebuild a product page with a two-column layout';
  await typeInComposer(getComposerEditor(container), prompt);
  await flush();
  await act(async () => send().click());
  await flushMore();
  expect(turnBodies[0]?.text).toBe(prompt);
  expect(turnBodies[0]?.hiddenInstructions).not.toContain('example.com/store');
});

it('submits HTML Design Website clone with Reference URL, attached template, and hidden design instructions', async () => {
  const { createdChats, turnBodies, flushMore, cloneButton, panel, urlInput, setUrl, send } = await renderWebsiteClone();
  const choiceGroups = () => [...panel().querySelectorAll('[role="group"]')];
  const selected = () => choiceGroups().map(group => group.querySelector('[aria-pressed="true"]')?.textContent);
  expect(panel().querySelector('.om-sa-model-menu-foot')).toBeNull();
  expect([...panel().querySelectorAll('.om-sa-popover-label')].map(el => el.textContent)).toEqual([
    'Reference website URL', 'Rebuild mode', 'Viewport',
  ]);
  expect(choiceGroups().map(group => group.querySelectorAll('button').length)).toEqual([3, 4]);
  expect(selected()).toEqual(['Faithful clone', 'Responsive']);

  await setUrl('example.com/store');
  expect(cloneButton.textContent).toBe('example.com · Clone settings');
  const reference = 'https://example.org/pricing?plan=pro';
  await setUrl(reference);
  expect(cloneButton.textContent).toBe('example.org · Clone settings');
  expect(send().disabled).toBe(false);
  await act(async () => choiceGroups()[0].querySelectorAll<HTMLButtonElement>('button')[1].click());
  await act(async () => choiceGroups()[1].querySelectorAll<HTMLButtonElement>('button')[2].click());
  expect(selected()).toEqual(['Brand remix', 'Tablet']);
  await act(async () => cloneButton.click());
  await flush();
  await act(async () => cloneButton.click());
  await flush();
  expect(urlInput().value).toBe(reference);
  expect(selected()).toEqual(['Brand remix', 'Tablet']);
  await act(async () => cloneButton.click());

  // Pick Style & Theme -> Bento + Dark
  const styleThemeBtn = [...container.querySelectorAll('.om-sa-composer-top-pill')].find(
    b => b.textContent?.includes('Style & Theme'),
  ) as HTMLButtonElement;
  expect(styleThemeBtn).toBeTruthy();
  await act(async () => styleThemeBtn.click());
  await flush();
  for (const label of ['Bento', 'Dark']) {
    const pill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
    expect(pill).toBeTruthy();
    await act(async () => pill.click());
    await flush();
  }

  // Attach the matching Design template card from the showcase
  const cloneCard = [...container.querySelectorAll('.om-sa-showcase-card')].find(
    el => el.textContent?.includes('Developer Docs Clone'),
  ) as HTMLButtonElement;
  expect(cloneCard).toBeTruthy();
  await act(async () => cloneCard.click());
  await flush();

  await typeInComposer(getComposerEditor(container), 'Rebuild pricing comparison section');
  await flush();
  const sendBtn = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
  await act(async () => sendBtn.click());
  await flushMore();

  expect(createdChats[0]?.body?.intent).toBe('design');
  expect(turnBodies[0]?.mode).toBe('design');
  expect(turnBodies[0]?.text).toBe('Rebuild pricing comparison section');
  expect(turnBodies[0]?.attachments?.some((att: any) => att.id === 'tpl-clone-1')).toBe(true);
  expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="web-clone"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Style: Bento');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Theme: Dark');
  expect(turnBodies[0]?.hiddenInstructions).toContain(reference);
  expect(turnBodies[0]?.hiddenInstructions).toContain('Rebuild: Brand remix');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Viewport: Tablet');
  expect(turnBodies[0]?.hiddenInstructions).toContain('opendesign_project_write');
  expect(container.querySelector('.om-sa-user-bubble')?.textContent).toBe('Rebuild pricing comparison section');
});

it('preserves legacy website/deck/image requested modes and design-template handoffs inside Design Studio', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  const cases: Array<{ mode: 'website' | 'deck' | 'document' | 'image'; designModule?: 'webgl'; expectedCard: string }> = [
    { mode: 'website', expectedCard: 'Prototype' },
    { mode: 'deck', expectedCard: 'Slide deck' },
    { mode: 'document', expectedCard: 'Document' },
    { mode: 'image', expectedCard: 'Image design' },
  ];

  for (const item of cases) {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode={item.mode}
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
    await flushMore();
    expectDesignLandingModule(item.expectedCard);
  }

  // Queued handoff from Design Studio (WebGL template) opens Design Studio WebGL with attachment
  queueSuperAgentHandoff(buildSuperAgentHandoff(
    { kind: 'design-template', id: 'tpl-webgl-1', title: '3D Shader Stage', scenario: 'webgl' },
    { prompt: 'Customize 3D Shader Stage', autoSend: false },
  ));

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flushMore();

  expectDesignLandingModule('WebGL');
  expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('3D Shader Stage');
  expect(getComposerEditor(container).textContent).toContain('Customize 3D Shader Stage');
});

it('opens Image design from the Design Studio shortcut', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flushMore();

  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="design"]')!.click());
  await flushMore();

  expectDesignLandingModule('Image design');
  expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All image scenes');
});

it('docks pending approvals above the locked composer and keeps failed tool steps collapsed by default', async () => {
  clearSuperAgentCache();
  const DOCK_CHAT_ID = '22222222-2222-4222-8222-222222222222';
  let currentChat: SuperAgentChat = {
    id: DOCK_CHAT_ID,
    title: 'Witch Artwork',
    intent: 'image',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'waiting',
    messages: [
      { id: 'u-1', role: 'user', text: 'Generate witch artwork', createdAt: 1001 },
      {
        id: 'r-1',
        role: 'reasoning',
        text: 'Inspecting workspace media provider configuration.',
        durationMs: 2200,
        createdAt: 1002,
      },
      {
        id: 't-fail-1',
        role: 'tool',
        text: 'Generated media',
        createdAt: 1003,
        toolEvent: {
          id: 'tool-fail-1',
          category: 'tool',
          label: 'Generated media',
          summary: 'project',
          status: 'failed',
          inputPreview: '{"prompt":"Sparks and Young Witch"}',
          outputPreview: 'Timed out',
        },
      },
    ],
    artifacts: [],
    approvals: [
      {
        id: 'appr-dock-1',
        kind: 'mcp',
        title: 'Generate image',
        detail: 'nano-banana-2-lite',
      },
      {
        id: 'appr-dock-2',
        kind: 'command',
        title: 'Run verification script',
        detail: 'npm run check',
      },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0, workflows: 0, models: 0, games: 0 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [{
          id: currentChat.id,
          title: currentChat.title,
          intent: currentChat.intent,
          engine: currentChat.engine,
          createdAt: currentChat.createdAt,
          updatedAt: currentChat.updatedAt,
          state: currentChat.state,
          messageCount: currentChat.messages.length,
          approvalCount: currentChat.approvals.length,
        }],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${DOCK_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${DOCK_CHAT_ID}/approve` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      const remaining = currentChat.approvals.filter(item => item.id !== body.approvalId);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        state: remaining.length > 0 ? 'waiting' : 'idle',
        approvals: remaining,
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={DOCK_CHAT_ID}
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
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-tool-row')).toBeTruthy();
  }, { timeout: 5000 });

  // Failed tool steps default collapsed and toggle cleanly via .om-sa-tool-trigger
  const toolRow = container.querySelector('.om-sa-tool-row')!;
  const toolTrigger = toolRow.querySelector<HTMLButtonElement>('.om-sa-tool-trigger')!;
  expect(toolRow.hasAttribute('data-open')).toBe(false);
  expect(toolRow.querySelector('.om-sa-tool-body')).toBeNull();
  expect(toolTrigger.getAttribute('aria-expanded')).toBe('false');

  await act(async () => toolTrigger.click());
  expect(toolRow.getAttribute('data-open')).toBe('true');
  expect(toolTrigger.getAttribute('aria-expanded')).toBe('true');
  expect(toolRow.querySelector('.om-sa-tool-body')?.textContent).toContain('Sparks and Young Witch');

  await act(async () => toolTrigger.click());
  expect(toolRow.hasAttribute('data-open')).toBe(false);
  expect(toolRow.querySelector('.om-sa-tool-body')).toBeNull();

  // Pending approvals render inside .om-sa-composer-wrap .om-sa-approval-dock (not inside .om-sa-messages)
  expect(container.querySelector('.om-sa-messages .om-sa-approval')).toBeNull();
  expect(container.querySelectorAll('.om-sa-composer-wrap .om-sa-approval-dock .om-sa-approval')).toHaveLength(2);
  expect(container.querySelector('.om-sa-head-status-badge[data-state="waiting"]')?.textContent).toBe('Approval needed');

  const composer = container.querySelector('.om-sa-composer')!;
  expect(composer.getAttribute('data-approval-pending')).toBe('true');
  expect(composer.querySelector('.om-sa-composer-approval-notice')?.textContent).toContain(
    'Confirm 2 pending actions above before sending your next message',
  );
  const editor = getComposerEditor(container);
  expect(editor.getAttribute('aria-disabled')).toBe('true');
  expect(editor.getAttribute('contenteditable')).toBe('false');
  expect(editor.getAttribute('data-placeholder')).toBe('Confirm or decline the pending action above to continue…');
  const attachBtn = composer.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!;
  expect(attachBtn.disabled).toBe(true);

  // Approve first pending action -> 1 remaining pending approval
  const approveFirst = [...container.querySelectorAll('.om-sa-approval-dock button')].find(
    b => b.textContent?.trim() === 'Approve',
  ) as HTMLButtonElement;
  await act(async () => approveFirst.click());
  await flush();

  expect(container.querySelectorAll('.om-sa-composer-wrap .om-sa-approval-dock .om-sa-approval')).toHaveLength(1);
  expect(composer.querySelector('.om-sa-composer-approval-notice')?.textContent).toContain(
    'Confirm the pending action above before sending your next message',
  );
  expect(editor.getAttribute('aria-disabled')).toBe('true');

  // Approve final pending action -> returns to idle and unlocks composer
  const approveSecond = [...container.querySelectorAll('.om-sa-approval-dock button')].find(
    b => b.textContent?.trim() === 'Approve',
  ) as HTMLButtonElement;
  await act(async () => approveSecond.click());
  await flush();

  expect(container.querySelector('.om-sa-composer-wrap .om-sa-approval-dock')).toBeNull();
  expect(container.querySelector('.om-sa-approval')).toBeNull();
  expect(composer.hasAttribute('data-approval-pending')).toBe(false);
  expect(composer.querySelector('.om-sa-composer-approval-notice')).toBeNull();
  expect(editor.hasAttribute('aria-disabled')).toBe(false);
  expect(editor.getAttribute('contenteditable')).toBe('true');
  expect(editor.getAttribute('data-placeholder')).not.toBe('Confirm or decline the pending action above to continue…');
  expect(attachBtn.disabled).toBe(false);
});

async function setupMultimodalSsotMocks() {
  const { builtinModels } = await import('../../../gateway/catalog');
  const { generationOptions } = await import('../../../shared/generation-options');
  const { invalidateGatewayCache } = await import('../motion/gatewayClient');
  invalidateGatewayCache();

  const models = builtinModels
    .filter(m =>
      [
        'atlascloud:google/nano-banana-2/text-to-image',
        'fal:fal-ai/flux/schnell',
        'codex:image-generation',
        'atlascloud:bytedance/seedance-2.0/text-to-video',
        'fal:fal-ai/wan/v2.2-a14b/text-to-video',
        'atlascloud:suno/chirp-v4',
        'fal:fal-ai/kokoro/american-english',
        'fal:fal-ai/elevenlabs/sound-effects/v2',
      ].includes(m.id),
    )
    .map(m => ({ ...m, generationOptions: generationOptions(m) }));

  const createdChats: Array<{ body: any; chat: SuperAgentChat }> = [];
  const turnBodies: any[] = [];
  let chatCounter = 0;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url === '/motion-api/models/capabilities') {
      return json({
        providers: [
          { id: 'atlascloud', ready: true, configured: true },
          { id: 'fal', ready: true, configured: true },
          { id: 'codex', ready: true, configured: true },
        ],
        routes: {
          image: 'atlascloud:google/nano-banana-2/text-to-image',
          video: 'atlascloud:bytedance/seedance-2.0/text-to-video',
          audio: 'atlascloud:suno/chirp-v4',
        },
      });
    }
    if (url.startsWith('/motion-api/models')) {
      return json({ models, nextOffset: null });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 3, workflows: 0, models: models.length, games: 0 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      chatCounter += 1;
      const chat: SuperAgentChat = {
        id: `eeee0000-0000-0000-0000-00000000000${chatCounter}`,
        title: 'SSOT Task',
        intent: body.intent ?? 'image',
        engine: 'codex',
        model: 'gpt-5',
        permissionMode: 'on-request',
        createdAt: 1000,
        updatedAt: 1000,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      createdChats.push({ body, chat });
      return json({ conversation: chat });
    }
    const turnMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/([^/]+)/turn$`));
    if (turnMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      const found = createdChats.find(c => c.chat.id === turnMatch[1])?.chat;
      return json({
        conversation: {
          ...(found ?? { id: turnMatch[1], title: 'SSOT', intent: 'image', engine: 'codex', permissionMode: 'on-request', createdAt: 1000, updatedAt: 1000, artifacts: [], approvals: [] }),
          state: 'running',
          messages: [{ id: 'u-1', role: 'user', text: body.text, createdAt: 2000 }],
        },
      });
    }
    return json({});
  }) as any;

  return { createdChats, turnBodies };
}

it('drives Image SSOT model switching, collapsible advanced parameters, parameter migration, and structured Agent submission', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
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
  await flushMore();

  const topBar = container.querySelector('.om-sa-design-footer-controls') ?? container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBar.textContent).toContain('Nano Banana 2');

  // Switch models and edit their settings without reopening the panel.
  const controls = topBar.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill');
  expect(controls).toHaveLength(3);
  const moodTrigger = controls[2];
  expect(moodTrigger.textContent).toBe('Style & Mood');
  await act(async () => moodTrigger.click());
  await flush();
  const warm = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-style-settings button')]
    .find(button => button.textContent === 'Warm')!;
  await act(async () => warm.click());
  await flush();
  const agentTitle = container.querySelector('.om-sa-composer-send .om-sa-model-trigger')?.getAttribute('title');
  const modelTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Nano Banana 2')) as HTMLButtonElement;
  await act(async () => modelTrigger.click());
  await flush();
  const settings = document.querySelector('.om-sa-creation-settings[aria-label="Parameter settings"]')!;
  expectDesignParameterChoices(settings);
  expect(settings.querySelector('[role="listbox"] [aria-selected="true"]')).not.toBeNull();
  const choiceGroup = (label: string) => settings.querySelector<HTMLElement>(`[role="group"][aria-label="${label}"]`)!;
  const activeChoices = (label: string) => [...choiceGroup(label).querySelectorAll('[aria-pressed="true"]')]
    .map(button => button.textContent);
  for (const name of ['Aspect ratio', 'Resolution', 'Output format', 'Thinking level']) {
    expect(choiceGroup(name).firstElementChild?.textContent).toBe('Smart');
    expect(activeChoices(name)).toEqual(['Smart']);
    expect(choiceGroup(name).textContent).not.toContain('default');
  }
  expect(settings.querySelector('.om-sa-param-field-head .om-sa-popover-label + .om-sa-popover-label')).toBeNull();
  const chooseSetting = async (label: string, group: Element = settings) => {
    const option = [...group.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(
      button => button.textContent?.trim().toLowerCase() === label.toLowerCase(),
    )!;
    await act(async () => option.click());
    await flush();
  };
  await chooseSetting('16:9');
  await chooseSetting('2K');
  expect(modelTrigger.textContent).toContain('16:9 · 2K');
  await chooseSetting('Smart', choiceGroup('Aspect ratio'));
  expect(activeChoices('Aspect ratio')).toEqual(['Smart']);
  expect(activeChoices('Resolution')).toEqual(['2K']);
  expect(modelTrigger.textContent).not.toContain('16:9');
  await chooseSetting('16:9');
  await chooseSetting('Smart', choiceGroup('Resolution'));
  expect(activeChoices('Aspect ratio')).toEqual(['16:9']);
  expect(activeChoices('Resolution')).toEqual(['Smart']);
  expect(modelTrigger.textContent).not.toContain('2K');
  const fluxRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('FLUX Schnell')) as HTMLButtonElement;
  expect(fluxRow).toBeTruthy();
  await act(async () => fluxRow.click());
  await flushMore();

  // Check the FLUX Schnell count bounds, then set PNG and Seed in Advanced parameters.
  expect(document.querySelector('.om-sa-creation-settings')).toBe(settings);
  expect(settings.textContent).not.toContain('Resolution');
  expect(settings.textContent).not.toContain('Smart');
  expect(activeChoices('Output format')).toEqual(['jpeg']);
  expect(modelTrigger.textContent).toContain('FLUX Schnell · 16:9 · x1');
  expect(moodTrigger.textContent).toBe('Warm');
  expect(settings.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('FLUX Schnell');

  const outputCount = document.querySelector<HTMLInputElement>('[data-slot="input-number-group"] input[aria-label="Output count"]');
  const outputCountFormInput = outputCount?.closest('[data-slot="input-number"]')?.nextElementSibling as HTMLInputElement | null;
  expect(outputCountFormInput?.min).toBe('1');
  expect(outputCountFormInput?.max).toBe('4');
  expect(outputCountFormInput?.step).toBe('1');

  const advDetails = document.querySelector('details.om-sa-adv-params') as HTMLDetailsElement;
  expect(advDetails).toBeTruthy();
  expect(advDetails.open).toBe(false);
  const advSummary = advDetails.querySelector('summary')!;
  await act(async () => advSummary.click());
  await flush();

  const pngPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === 'png') as HTMLButtonElement;
  expect(pngPill).toBeTruthy();
  await act(async () => pngPill.click());
  await flush();

  const seedInput = document.querySelector('[data-slot="input-number-group"] input[aria-label="Seed"]') as HTMLInputElement;
  expect(seedInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(seedInput, '123');
    seedInput.dispatchEvent(new Event('input', { bubbles: true }));
    seedInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();

  // Keep compatible overrides and drop FLUX-only fields.
  const nanoRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('Nano Banana 2')) as HTMLButtonElement;
  await act(async () => nanoRow.click());
  await flushMore();

  expect(document.querySelector('.om-sa-creation-settings')).toBe(settings);
  expect(settings.textContent).toContain('Resolution');
  expect(settings.querySelector('input[aria-label="Output count"]')).toBeNull();
  expect(modelTrigger.textContent).toContain('16:9');
  expect(topBar.querySelector('.om-sa-param-badge')?.textContent).toBe('+2');
  expect(activeChoices('Output format')).toEqual(['png']);
  await chooseSetting('Smart', choiceGroup('Aspect ratio'));
  expect(activeChoices('Aspect ratio')).toEqual(['Smart']);
  expect(container.querySelector('.om-sa-composer-send .om-sa-model-trigger')?.getAttribute('title')).toBe(agentTitle);
  await act(async () => modelTrigger.click());
  await flush();

  await typeInComposer(getComposerEditor(container), 'Studio lighting watch render');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('model="atlascloud:google/nano-banana-2/text-to-image"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Lighting: Warm');
  expect(turnBodies[0]?.hiddenInstructions).not.toMatch(/"aspect_ratio"|"resolution"|"smart"/i);
  expect(turnBodies[0]?.hiddenInstructions).toContain('"output_format":"png"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"seed":123');
});

it('drives AI Video SSOT engine switch, choice constraints, advanced parameters, and submission', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="media"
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
  await flushMore();

  const topBar = container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBar.textContent).toContain('AI Video');

  // Switch the generation method to Motion graphics and back to AI Video.
  const engineTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('AI Video')) as HTMLButtonElement;
  await act(async () => engineTrigger.click());
  await flush();
  const motionChoice = [...document.querySelectorAll('[aria-label="Generation method"] button')].find(b => b.textContent?.includes('Motion graphics')) as HTMLButtonElement;
  await act(async () => motionChoice.click());
  await flushMore();
  expect(topBar.textContent).toContain('Motion graphics');
  expect(container.querySelector('.om-sa-mode-hero .om-breadcrumb')).toBeNull();

  const motionEngineTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Motion graphics')) as HTMLButtonElement;
  await act(async () => motionEngineTrigger.click());
  await flush();
  const aiVideoChoice = [...document.querySelectorAll('[aria-label="Generation method"] button')].find(b => b.textContent?.includes('AI Video')) as HTMLButtonElement;
  await act(async () => aiVideoChoice.click());
  await flushMore();

  expect(topBar.textContent).toContain('Seedance 2.0');
  expect(topBar.textContent).toContain('First frame');

  // Open Seedance Parameters popover: select 4k resolution (enforces ratio='16:9') + Advanced Bitrate='high'
  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Audio')) as HTMLButtonElement;
  expect(paramTrigger).toBeTruthy();
  await act(async () => paramTrigger.click());
  await flush();

  const fourKPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === '4k') as HTMLButtonElement;
  await act(async () => fourKPill.click());
  await flush();

  const advSummary = document.querySelector('details.om-sa-adv-params summary')!;
  await act(async () => advSummary.click());
  await flush();
  const highBitrate = [...document.querySelectorAll('.om-sa-adv-body .om-sa-popover-pill')].find(
    b => b.textContent?.trim().toLowerCase() === 'high',
  ) as HTMLButtonElement;
  expect(highBitrate).toBeTruthy();
  await act(async () => highBitrate.click());
  await flush();

  await typeInComposer(getComposerEditor(container), 'Aerial drone shot of ocean cliffs');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('modality="video"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('model="atlascloud:bytedance/seedance-2.0/text-to-video"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"resolution":"4k"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"ratio":"16:9"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"bitrate_mode":"high"');
});

it('drives Audio SSOT sub-type switching, speech model parameters, and Voiceover submission', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="audio"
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
  await flushMore();

  const topBar = container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBar.textContent).toContain('Music');

  // Explicitly choose Suno v4 under Music, then switch Audio type -> Sound FX: incompatible Suno v4 resets to SFX model
  const audioModelTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Suno')) as HTMLButtonElement;
  expect(audioModelTrigger).toBeTruthy();
  await act(async () => audioModelTrigger.click());
  await flush();
  const sunoRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('Suno')) as HTMLButtonElement;
  expect(sunoRow).toBeTruthy();
  await act(async () => sunoRow.click());
  await flushMore();

  const musicTypeTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Music')) as HTMLButtonElement;
  await act(async () => musicTypeTrigger.click());
  await flush();
  const sfxPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.includes('Sound FX')) as HTMLButtonElement;
  expect(sfxPill).toBeTruthy();
  await act(async () => sfxPill.click());
  await flushMore();

  expect(topBar.textContent).toContain('ElevenLabs Sound Effects');
  expect(topBar.textContent).not.toContain('Suno');

  // Switch Audio type -> Voiceover (prioritizes Kokoro)
  const audioTypeTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Sound FX')) as HTMLButtonElement;
  await act(async () => audioTypeTrigger.click());
  await flush();
  const voiceoverPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.includes('Voiceover')) as HTMLButtonElement;
  await act(async () => voiceoverPill.click());
  await flushMore();

  expect(topBar.textContent).toContain('Kokoro');

  // Open Voice pill and choose af_bella
  const voiceTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Heart')) as HTMLButtonElement;
  expect(voiceTrigger).toBeTruthy();
  await act(async () => voiceTrigger.click());
  await flush();
  const bellaPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === 'Bella') as HTMLButtonElement;
  await act(async () => bellaPill.click());
  await flush();

  // Open Parameters popover (only remaining field is advanced Speech speed -> auto-expanded)
  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Parameters')) as HTMLButtonElement;
  await act(async () => paramTrigger.click());
  await flush();
  const advDetails = document.querySelector('details.om-sa-adv-params') as HTMLDetailsElement;
  expect(advDetails.open).toBe(true);

  const speedInput = document.querySelector('[data-slot="input-number-group"] input[aria-label="Speech speed"]') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(speedInput, '1.2');
    speedInput.dispatchEvent(new Event('input', { bubbles: true }));
    speedInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();

  await typeInComposer(getComposerEditor(container), 'Narrate product launch opener');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('modality="audio"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('mode="text-to-speech"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('model="fal:fal-ai/kokoro/american-english"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"voice":"af_bella"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"speed":1.2');
});

it('defaults to Steer while running and flips to Queue on Ctrl/Cmd+Enter', async () => {
  clearSuperAgentCache();
  localStorage.removeItem('hf-studio-ui-preferences');
  setFollowUpBehavior('steer');
  const STEER_CHAT_ID = '33333333-3333-4333-8333-333333333333';
  const steerReply = Promise.withResolvers<void>();
  const stopReply = Promise.withResolvers<void>();
  const turnBodies: any[] = [];
  const queueBodies: any[] = [];
  let currentChat: SuperAgentChat = {
    id: STEER_CHAT_ID,
    title: 'Active Task',
    intent: 'coding',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [{ id: 'u1', role: 'user', text: 'Initial running prompt', createdAt: 1001 }],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({ counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0 }, items: [], generatedAt: Date.now() });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [{ id: currentChat.id, title: currentChat.title, intent: currentChat.intent, engine: currentChat.engine, createdAt: 1000, updatedAt: currentChat.updatedAt, state: currentChat.state, artifactCount: 0, messageCount: currentChat.messages.length }] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}/turn` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      await steerReply.promise;
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        state: 'running',
        messages: [...currentChat.messages, { id: `u-${turnBodies.length + 1}`, role: 'user', text: body.text, createdAt: Date.now() }],
      };
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}/queue` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      queueBodies.push(body);
      const qId = `q-${queueBodies.length}`;
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: [
          ...(currentChat.queuedMessages ?? []),
          { id: qId, requestId: body.requestId, text: body.text, createdAt: Date.now(), updatedAt: Date.now() },
        ],
      };
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}/stop` && method === 'POST') {
      await stopReply.promise;
      currentChat = { ...currentChat, state: 'idle', updatedAt: currentChat.updatedAt + 1 };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={STEER_CHAT_ID}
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
    await vi.waitFor(async () => {
      await flush();
      expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    }, { timeout: 5000 });

    // No composer Steer/Queue entry pill is rendered; behavior follows Settings
    expect(container.querySelector('.om-sa-followup-pill')).toBeNull();

    const editor = getComposerEditor(container);

    await typeInComposer(editor, 'Redirect current task');
    await flush();

    expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    const actionButtons = container.querySelectorAll<HTMLButtonElement>('.om-sa-composer .om-sa-send-btn');
    expect([...actionButtons].map(button => button.getAttribute('aria-label'))).toEqual(['Stop']);
    expect(actionButtons[0].disabled).toBe(false);

    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(editor.textContent).toBe('');
    expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn[data-stop]')?.disabled).toBe(true);
    await act(async () => steerReply.resolve());
    await flush();
    expect(turnBodies).toHaveLength(1);
    expect(turnBodies[0]).toMatchObject({ text: 'Redirect current task', followUpBehavior: 'steer' });

    // Ctrl+Enter sends the opposite behavior (Queue) for a single message and clears composer
    await typeInComposer(editor, 'Queue this after steer', { clear: true });
    await flush();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(editor.textContent).toBe('');
    await flush();

    expect(queueBodies).toHaveLength(1);
    expect(queueBodies[0].text).toBe('Queue this after steer');
    expect(container.querySelector('.om-sa-queue-panel .om-sa-queue-count')?.textContent).toBe('1');
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).toContain('Queue this after steer');

    const stop = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn[data-stop]')!;
    await act(async () => stop().click());
    expect(stop().disabled).toBe(true);
    expect(stop().getAttribute('aria-busy')).toBe('true');
    await act(async () => stopReply.resolve());
    await flush();
    expect(stop()).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-send-btn')?.getAttribute('aria-label')).toBe('Send');
  } finally {
    setFollowUpBehavior('steer');
    localStorage.removeItem('hf-studio-ui-preferences');
  }
});

it('queues follow-ups with attachments and supports Edit backfill, Send Now, and Delete', async () => {
  clearSuperAgentCache();
  localStorage.removeItem('hf-studio-ui-preferences');
  setFollowUpBehavior('steer');
  const QUEUE_CHAT_ID = '44444444-4444-4444-8444-444444444444';
  const patchCalls: any[] = [];
  let seq = 0;
  let currentChat: SuperAgentChat = {
    id: QUEUE_CHAT_ID,
    title: 'Queue Task',
    intent: 'design',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [{ id: 'u1', role: 'user', text: 'Working on layout', createdAt: 1001 }],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [{ id: currentChat.id, title: currentChat.title, intent: currentChat.intent, engine: currentChat.engine, createdAt: 1000, updatedAt: currentChat.updatedAt, state: currentChat.state, artifactCount: 0, messageCount: currentChat.messages.length }] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}/queue` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      seq += 1;
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: [
          ...(currentChat.queuedMessages ?? []),
          {
            id: `q-${seq}`,
            requestId: body.requestId,
            text: body.text,
            ...(body.segments?.length ? { segments: body.segments } : {}),
            ...(body.attachments?.length ? { attachments: body.attachments } : {}),
            ...(body.contextTags?.length ? { contextTags: body.contextTags } : {}),
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      };
      return json({ conversation: currentChat });
    }
    const patchMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}/queue/([^/]+)$`));
    if (patchMatch && method === 'PATCH') {
      const qId = decodeURIComponent(patchMatch[1]);
      const body = JSON.parse(String(init?.body || '{}'));
      patchCalls.push({ qId, body });
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: (currentChat.queuedMessages ?? []).map(item =>
          item.id === qId
            ? {
                ...item,
                text: body.text,
                ...(body.segments ? { segments: body.segments } : {}),
                attachments: body.attachments,
                updatedAt: Date.now(),
              }
            : item,
        ),
      };
      return json({ conversation: currentChat });
    }
    if (patchMatch && method === 'DELETE') {
      const qId = decodeURIComponent(patchMatch[1]);
      const rest = (currentChat.queuedMessages ?? []).filter(item => item.id !== qId);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: rest.length ? rest : undefined,
      };
      return json({ conversation: currentChat });
    }
    const sendMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}/queue/([^/]+)/send$`));
    if (sendMatch && method === 'POST') {
      const qId = decodeURIComponent(sendMatch[1]);
      const target = currentChat.queuedMessages?.find(item => item.id === qId);
      const rest = (currentChat.queuedMessages ?? []).filter(item => item.id !== qId);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        state: 'running',
        queuedMessages: rest.length ? rest : undefined,
        messages: target ? [...currentChat.messages, { id: `u-${qId}`, role: 'user', text: target.text, createdAt: Date.now() }] : currentChat.messages,
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={QUEUE_CHAT_ID}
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
    await vi.waitFor(async () => {
      await flush();
      expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    }, { timeout: 5000 });

    // Composer never renders Steer/Queue toggle pill or Approval Mode trigger
    expect(container.querySelector('.om-sa-followup-pill')).toBeNull();
    expect(container.querySelector('.om-sa-settings-trigger')).toBeNull();
    expect(container.querySelector('button[aria-label="Agent settings"]')).toBeNull();

    // Follow-up behavior is configured via Settings and picked up reactively without a composer pill
    await act(async () => setFollowUpBehavior('queue'));
    await flush();
    expect(container.querySelector('.om-sa-followup-pill')).toBeNull();

    // Attach workspace asset ("Neon Arcade") while agent is running & queue 1st item
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
    await vi.waitFor(async () => {
      await flush();
      expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Neon Arcade'))).toBe(true);
    }, { timeout: 3000 });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('Neon Arcade'))!.click();
    });
    await flush();
    expect(container.querySelector('.om-sa-composer .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');

    const editor = getComposerEditor(container);
    await typeInComposer(editor, 'Inspect attached resource first');
    await flush();
    await act(async () => editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(editor.textContent).toBe('');
    await flush();

    // Queue 2nd item
    await typeInComposer(editor, 'Second follow-up check');
    await flush();
    await act(async () => editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(editor.textContent).toBe('');
    await flush();

    expect(container.querySelector('.om-sa-queue-count')?.textContent).toBe('2');
    const firstRow = container.querySelectorAll('.om-sa-queue-row')[0];
    expect(firstRow.textContent).toContain('Inspect attached resource first');

    // Edit 1st queued item -> backfills structured mention + text into composer -> save updates in place
    await act(async () => firstRow.querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!.click());
    await flush();
    expect(container.querySelector('.om-sa-composer')?.getAttribute('data-editing-queued')).toBe('true');
    expect(container.querySelector('.om-sa-composer-edit-banner')?.textContent).toContain('Editing queued message');
    expect(editor.textContent).toContain('Inspect attached resource first');
    expect(container.querySelector('.om-sa-composer .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');

    await typeInComposer(editor, ' updated');
    await flush();
    await act(async () => editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    await flush();

    expect(patchCalls).toHaveLength(1);
    expect(patchCalls[0].body.text).toContain('Inspect attached resource first updated');
    expect(patchCalls[0].body.attachments?.length).toBeGreaterThan(0);
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).toContain('Inspect attached resource first updated');

    // Send Now on 1st item -> removes it from queue and starts turn immediately
    await act(async () => container.querySelectorAll('.om-sa-queue-row')[0].querySelector<HTMLButtonElement>('button[aria-label="Send Now"]')!.click());
    await flush();
    expect(container.querySelector('.om-sa-queue-count')?.textContent).toBe('1');
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).not.toContain('Inspect attached resource first updated');
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).toContain('Second follow-up check');

    // Delete remaining queued item -> removes queue panel
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click());
    await flush();
    expect(container.querySelector('.om-sa-queue-panel')).toBeNull();
  } finally {
    setFollowUpBehavior('steer');
    localStorage.removeItem('hf-studio-ui-preferences');
  }
});

it('opens categorized mention menu via + and @ in a conversation, filters categories, and combines inline text + file + Brand Kit + Skill + Conversation', async () => {
  clearSuperAgentCache();
  const REF_CHAT_ID = '77777777-7777-4777-8777-777777777777';
  const richResources: SuperAgentResourceCatalog = {
    counts: { ...sampleResources.counts, skills: 1, designTemplates: 1 },
    generatedAt: Date.now(),
    items: [
      ...sampleResources.items,
      { id: 'skill-brand-motion', kind: 'skill', title: 'Kinetic Brand Titles', subtitle: 'Broadcast opener skill' },
      { id: 'motion-full-chain', kind: 'workflow', title: 'Idea to Motion Film' },
      { id: 'tpl-saas-hero', kind: 'design-template', title: 'SaaS Hero Kit', subtitle: 'prototype · Marketing', scenario: 'prototype' },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(richResources);
    }
    if (url.startsWith(`${SUPER_AGENT_API}/files`)) {
      return json({
        items: [
          {
            id: 'custom:skills/demo/agents',
            kind: 'folder',
            title: 'agents',
            subtitle: 'skills/demo',
            filePath: 'skills/demo/agents',
            rootKey: 'custom',
          },
          {
            id: 'custom:AGENTS.md',
            kind: 'file',
            title: 'AGENTS.md',
            subtitle: 'repo',
            filePath: 'AGENTS.md',
            rootKey: 'custom',
            sizeBytes: 4096,
            mimeType: 'text/markdown',
          },
          {
            id: 'custom:docs',
            kind: 'folder',
            title: 'docs',
            subtitle: 'repo/docs',
            filePath: 'docs',
            rootKey: 'custom',
          },
        ],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && method === 'GET') {
      return json({ conversation: { ...sampleChat, state: 'idle', approvals: [], artifacts: [] } });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [
          {
            id: REF_CHAT_ID,
            title: 'Q4 Design System Spec',
            intent: 'design',
            engine: 'codex',
            state: 'idle',
            artifactCount: 1,
            messageCount: 8,
            createdAt: 1000,
            updatedAt: 5000,
          },
        ],
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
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
  await flush();

  const editor = getComposerEditor(container);

  // 1. Typing @ places Add actions first and Commands second (without top category tabs or bottom hint footer); typing @AGENTS ranks exact/stem match #1
  await typeInComposer(editor, 'Compare @');
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
    expect(document.querySelector('.om-sa-mention-cats-bar')).toBeNull();
    expect(document.querySelector('.om-sa-mention-foot')).toBeNull();
    const sectionLabels = [...document.querySelectorAll('.om-sa-mention-section-label')].map(el => el.textContent?.trim());
    expect(sectionLabels[0]).toBe('Add');
    expect(sectionLabels[1]).toBe('Commands');
    const firstRows = [...document.querySelectorAll('.om-sa-mention-row')].slice(0, 5).map(r => r.textContent ?? '');
    expect(firstRows[0]).toContain('Upload files');
    expect(firstRows[1]).toContain('Attach folder');
    expect(firstRows[2]).toContain('Compact');
    expect(firstRows[3]).toContain('Export');
    expect(firstRows[4]).toContain('Feedback');
  }, { timeout: 3000 });

  await typeInComposer(editor, 'AGENTS');
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
    const firstRow = document.querySelector('.om-sa-mention-row');
    expect(firstRow?.textContent).toContain('AGENTS.md');
  }, { timeout: 3000 });

  await act(async () => {
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeNull();
  }, { timeout: 3000 });
  expect(editor.querySelector('.om-sa-inline-mention')?.textContent?.trim()).toBe('AGENTS.md');
  expect(editor.textContent).not.toContain('@AGENTS');

  // 2. Opening via + shows clean search input (no category tabs/footer) -> add Conversation, Brand Kit, and Skill
  const pickViaPlusMenu = async (itemTitle: string) => {
    if (!document.querySelector('.om-sa-mention-menu')) {
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
      await flush();
    }
    expect(document.querySelector('.om-sa-mention-cats-bar')).toBeNull();
    expect(document.querySelector('.om-sa-mention-foot')).toBeNull();
    await vi.waitFor(async () => {
      await flush();
      expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes(itemTitle))).toBe(true);
    }, { timeout: 3000 });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes(itemTitle))!.click();
    });
    await flush();
  };

  await pickViaPlusMenu('Q4 Design System Spec');
  await pickViaPlusMenu('Vercel');
  await pickViaPlusMenu('Kinetic Brand Titles');

  const inlineChips = [...container.querySelectorAll('.om-sa-composer .om-sa-inline-mention')].map(el => el.textContent?.trim());
  expect(inlineChips).toEqual(['AGENTS.md', 'Q4 Design System Spec', 'Vercel', 'Kinetic Brand Titles']);
  // Inline mentions should not duplicate inside the separate tray bar
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();

  // 3. Chinese and English title searches both find the workflow in the English UI.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await flush();
  const searchInput = document.querySelector<HTMLInputElement>('.om-sa-mention-search input')!;
  expect(searchInput).toBeTruthy();
  const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  for (const query of ['创意到动效短片', 'Idea to Motion Film']) {
    await act(async () => {
      setInputValue.call(searchInput, query);
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(async () => {
      await flush();
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) =>
        String(url).startsWith(`${SUPER_AGENT_API}/resources?`)
        && new URL(String(url), location.href).searchParams.get('query') === query,
      )).toBe(true);
      expect(document.querySelector('.om-sa-mention-list')?.textContent).toContain('Idea to Motion Film');
    }, { timeout: 3000 });
  }
  // Escape closes the menu while searching.
  await act(async () => {
    searchInput.focus();
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeNull();
  }, { timeout: 3000 });

  // 3b. Typing /feed opens slash Commands menu and Enter launches the Feedback dialog cleanly
  await typeInComposer(editor, ' /feed');
  await vi.waitFor(async () => {
    await flush();
    const menu = document.querySelector('.om-sa-mention-menu');
    expect(menu?.getAttribute('data-source')).toBe('slash');
    const firstRow = document.querySelector('.om-sa-mention-row');
    expect(firstRow?.textContent).toContain('Feedback');
  }, { timeout: 3000 });

  await act(async () => {
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-feedback-dialog')).toBeTruthy();
  }, { timeout: 3000 });
  expect(editor.textContent).not.toContain('/feed');
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.om-sa-feedback-cancel-btn')!.click();
  });
  await flush();

  // 4. Toggling active={false} dismisses an open mention menu cleanly
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await flush();
  expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active={false}
          chatId={CHAT_ID}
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
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeNull();
  }, { timeout: 3000 });
});

it('renders scenario icons instead of broken HTML preview images and falls back on broken image error in mention menu', async () => {
  clearSuperAgentCache();
  const catalogWithHtmlAndBrokenImg: SuperAgentResourceCatalog = {
    counts: { ...sampleResources.counts, designTemplates: 1, motionTemplates: 1, designProjects: 1 },
    generatedAt: Date.now(),
    items: [
      {
        id: 'velar',
        kind: 'design-template',
        title: 'Velar Luxury Real Estate',
        subtitle: 'Prototype · design',
        scenario: 'prototype',
        previewUrl: '/motion-api/design/catalog/templates/velar/preview/index.html',
      },
      {
        id: 'kinetic-reel',
        kind: 'motion-template',
        title: 'Kinetic Reel',
        subtitle: '16:9 · Motion',
        previewUrl: '/motion-api/templates/kinetic-reel/poster.png',
      },
      {
        id: 'proj-resume',
        kind: 'design-project',
        title: 'Interactive Resume',
        subtitle: 'Prototype',
        scenario: 'prototype',
        previewUrl: '/motion-api/design/raw/proj-resume/index.html',
      },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(catalogWithHtmlAndBrokenImg);
    }
    if (url.startsWith(`${SUPER_AGENT_API}/files`)) {
      return json({ items: [] });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/chats`)) {
      return json({ conversations: [] });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flush();

  await typeInComposer(getComposerEditor(container), '@');
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Velar Luxury Real Estate'))).toBe(true);
  }, { timeout: 3000 });

  const findRow = (title: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes(title));

  const designTplRow = findRow('Velar Luxury Real Estate')!;
  expect(designTplRow).toBeTruthy();
  expect(designTplRow.querySelectorAll('img')).toHaveLength(0);
  expect(designTplRow.querySelector('.om-sa-mention-row-thumb svg')).toBeTruthy();

  const designProjRow = findRow('Interactive Resume')!;
  expect(designProjRow).toBeTruthy();
  expect(designProjRow.querySelectorAll('img')).toHaveLength(0);
  expect(designProjRow.querySelector('.om-sa-mention-row-thumb svg')).toBeTruthy();

  const motionTplRow = findRow('Kinetic Reel')!;
  expect(motionTplRow).toBeTruthy();
  const motionImg = motionTplRow.querySelector<HTMLImageElement>('.om-sa-mention-row-thumb img')!;
  expect(motionImg).toBeTruthy();
  expect(motionImg.getAttribute('src')).toBe('/motion-api/templates/kinetic-reel/poster.png');

  await act(async () => {
    motionImg.dispatchEvent(new Event('error'));
  });
  await flush();

  expect(motionTplRow.querySelectorAll('img')).toHaveLength(0);
  expect(motionTplRow.querySelector('.om-sa-mention-row-thumb svg')).toBeTruthy();
});

it('uploads arbitrary non-media files via file input, drag-and-drop, and clipboard paste into inline composer mentions', async () => {
  clearSuperAgentCache();
  const uploadCalls: { name: string; contentType: string }[] = [];
  let seq = 0;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/uploads` && init?.method === 'POST') {
      seq += 1;
      const headers = new Headers(init.headers);
      const decodedName = decodeURIComponent(headers.get('X-File-Name') || `file-${seq}.txt`);
      uploadCalls.push({ name: decodedName, contentType: headers.get('Content-Type') || '' });
      return json({
        attachment: {
          id: `up-${seq}`,
          kind: 'file',
          title: decodedName,
          subtitle: 'Uploaded file',
          rootKey: 'upload',
          filePath: decodedName,
          sizeBytes: 128,
          mimeType: headers.get('Content-Type') || 'text/plain',
          previewUrl: `${SUPER_AGENT_API}/uploads/up-${seq}`,
        },
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flush();

  // 1. File input upload (.md)
  const fileInputs = [...container.querySelectorAll<HTMLInputElement>('input[type="file"]')];
  expect(fileInputs.length).toBeGreaterThanOrEqual(2);
  const mdFile = new File(['# Notes\nhello'], 'spec.md', { type: 'text/markdown' });
  await act(async () => {
    Object.defineProperty(fileInputs[0], 'files', { value: [mdFile], configurable: true });
    fileInputs[0].dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  });

  // 2. Drag & drop (.json) onto conversation stream
  const jsonFile = new File(['{"tokens":true}'], 'tokens.json', { type: 'application/json' });
  const streamEl = container.querySelector<HTMLElement>('.om-sa-stream')!;
  await act(async () => {
    const dropEv = new Event('drop', { bubbles: true, cancelable: true }) as unknown as DragEvent;
    Object.defineProperty(dropEv, 'dataTransfer', { value: { files: [jsonFile], types: ['Files'] } });
    streamEl.dispatchEvent(dropEv);
    await flush();
  });

  // 3. Clipboard paste (.csv) into Lexical editor
  const csvFile = new File(['col1,col2\na,b'], 'metrics.csv', { type: 'text/csv' });
  const editor = getComposerEditor(container);
  await act(async () => {
    editor.focus();
    const pasteEv = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
    Object.defineProperty(pasteEv, 'clipboardData', {
      value: {
        getData: () => '',
        files: [csvFile],
        items: [{ kind: 'file', getAsFile: () => csvFile }],
      },
    });
    editor.dispatchEvent(pasteEv);
    await flush();
  });

  expect(uploadCalls.map(u => u.name)).toEqual(['spec.md', 'tokens.json', 'metrics.csv']);
  const inlineTitles = [...container.querySelectorAll('.om-sa-composer .om-sa-inline-mention')].map(el => el.textContent?.trim());
  expect(inlineTitles).toEqual(['spec.md', 'tokens.json', 'metrics.csv']);
});

registerWorkspaceUploadTests(() => ({ root, container }), sampleResources, flush);

it('renders clickable inline mention chips in UserMessageBubble, previews workspace files in draft mode without creating a chat, and switches referenced conversations', async () => {
  clearSuperAgentCache();
  const REF_CHAT_ID = '88888888-8888-4888-8888-888888888888';
  const CREATED_CHAT_ID = '99999999-9999-4999-8999-999999999999';
  const createChatCalls: any[] = [];
  const turnBodies: any[] = [];
  const onChatIdChange = vi.fn();
  let createdChat: SuperAgentChat | null = null;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url.startsWith(`${SUPER_AGENT_API}/files`)) {
      return json({
        items: [
          {
            id: 'custom:README.md',
            kind: 'file',
            title: 'README.md',
            subtitle: 'repo',
            filePath: 'README.md',
            rootKey: 'custom',
            sizeBytes: 1024,
            mimeType: 'text/markdown',
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/file-content`)) {
      return json({
        path: 'README.md',
        content: '# OpenMotion\nSuper Agent workspace documentation.\n',
        binary: false,
        sizeBytes: 49,
        mimeType: 'text/markdown',
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [
          {
            id: REF_CHAT_ID,
            title: 'Prior Research Thread',
            intent: 'chat',
            engine: 'codex',
            state: 'idle',
            artifactCount: 0,
            messageCount: 4,
            createdAt: 1000,
            updatedAt: 5000,
          },
        ],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      createChatCalls.push(JSON.parse(String(init?.body || '{}')));
      createdChat = {
        id: CREATED_CHAT_ID,
        title: 'New conversation',
        engine: 'codex',
        permissionMode: 'on-request',
        createdAt: 6000,
        updatedAt: 6000,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CREATED_CHAT_ID}/turn` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      createdChat = {
        ...createdChat!,
        state: 'running',
        updatedAt: 6001,
        messages: [
          {
            id: 'u-mention-1',
            role: 'user',
            text: body.text,
            segments: body.segments,
            attachments: body.attachments,
            createdAt: 6001,
          },
        ],
      };
      return json({ conversation: createdChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flush();

  // Attach README.md and Prior Research Thread inline
  await typeInComposer(getComposerEditor(container), 'Summarize @README');
  await vi.waitFor(async () => {
    await flush();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('README.md'))).toBe(true);
  }, { timeout: 3000 });
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('README.md'))!.click();
  });
  await flush();

  // Clicking the draft inline README.md chip previews it in ArtifactBrowserPane WITHOUT creating a server chat
  const draftFileChip = container.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-inline-mention[data-kind="file"]')!;
  expect(draftFileChip).toBeTruthy();
  await act(async () => draftFileChip.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-workspace-file-view .om-sa-markdown-doc')?.textContent).toContain('OpenMotion');
  }, { timeout: 3000 });
  expect(createChatCalls).toHaveLength(0);

  // Also add referenced conversation chip inline, then submit
  await typeInComposer(getComposerEditor(container), ' @Prior');
  await vi.waitFor(async () => {
    await flush();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Prior Research Thread'))).toBe(true);
  }, { timeout: 3000 });
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('Prior Research Thread'))!.click();
  });
  await flush();

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await flush();

  expect(turnBodies).toHaveLength(1);
  expect(turnBodies[0].segments?.some((s: any) => s.type === 'mention' && s.kind === 'file')).toBe(true);
  expect(turnBodies[0].segments?.some((s: any) => s.type === 'mention' && s.kind === 'chat')).toBe(true);

  // UserMessageBubble renders both clickable inline chips and avoids duplicating them above the bubble
  const sentInlineChips = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-user-bubble .om-sa-inline-mention')];
  expect(sentInlineChips.map(el => el.textContent?.trim())).toEqual(['README.md', 'Prior Research Thread']);
  expect(container.querySelector('.om-sa-message[data-role="user"] .om-sa-msg-attachments')).toBeNull();

  // Clicking the referenced conversation chip switches to that chat
  await act(async () => sentInlineChips[1].click());
  expect(onChatIdChange).toHaveBeenCalledWith(REF_CHAT_ID);
});

it('auto-attaches sample reference images for edit cards, syncs scene/audioType, and sends clean asset directives', async () => {
  const sentTurns: any[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({
        agents: [
          {
            id: 'antigravity',
            label: 'Antigravity',
            icon: 'antigravity',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'default', label: 'Default' }],
          },
        ],
      });
    }
    if (url.startsWith('/motion-api/models/gateway')) {
      return json({
        status: {
          providers: [
            {
              id: 'account',
              label: 'OpenDesign',
              enabled: true,
              configured: true,
              available: true,
              credentialSource: 'account',
              verification: 'unverified',
              mediaEntitlement: 'included',
            },
          ],
          routes: {
            image: 'account:gpt-image-2.6-flare',
            audio: 'account:elevenlabs-music-v2',
          },
          capabilities: [],
        },
        models: [
          {
            id: 'account:gpt-image-2.6-flare',
            provider: 'account',
            modelId: 'gpt-image-2.6-flare',
            label: 'gpt-image-2.6-flare',
            modality: 'image',
            mode: 'text-to-image',
            source: 'live',
            supportsImageReference: true,
            maxInputImages: 1,
          },
          {
            id: 'account:elevenlabs-music-v2',
            provider: 'account',
            modelId: 'elevenlabs-music-v2',
            label: 'ElevenLabs Music',
            modality: 'audio',
            mode: 'text-to-audio',
            source: 'builtin',
          },
          {
            id: 'account:elevenlabs-v3',
            provider: 'account',
            modelId: 'elevenlabs-v3',
            label: 'ElevenLabs Voice',
            modality: 'audio',
            mode: 'text-to-speech',
            source: 'builtin',
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      return json({
        conversation: {
          ...sampleChat,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          messages: [],
          artifacts: [],
          approvals: [],
          state: 'idle',
        },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb` && (!init?.method || init.method === 'GET')) {
      return json({
        conversation: {
          ...sampleChat,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          messages: [],
          artifacts: [],
          approvals: [],
          state: 'idle',
        },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [] });
    if (url.includes('/motion-api/assets/upload')) {
      return json({
        asset: {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'speaker-studio.webp',
          modality: 'image',
          currentVersionId: '22222222-2222-4222-8222-222222222222',
          versions: [{ id: '22222222-2222-4222-8222-222222222222', mimeType: 'image/webp' }],
        },
      });
    }
    if (url.endsWith('.webp') || url.endsWith('.jpg') || url.startsWith('data:')) {
      return new Response(new Uint8Array([82, 73, 70, 70]), { status: 200, headers: { 'Content-Type': 'image/webp' } });
    }
    if (url.endsWith('/turn') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      sentTurns.push(body);
      return json({
        conversation: {
          ...sampleChat,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          state: 'running',
          messages: [{ id: 'u1', role: 'user', text: body.text, createdAt: Date.now() }],
        },
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flush();

  // Open Design Studio -> defaults to Image design -> click "From studio to living room" edit card
  await act(async () => {
    [...container.querySelectorAll<HTMLButtonElement>('.om-sa-starter-card')].find(b => b.textContent?.includes('Design Studio'))!.click();
  });
  await flush();

  const editCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')].find(
    b => b.textContent?.includes('From studio to living room'),
  )!;
  expect(editCard).toBeTruthy();
  await act(async () => editCard.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('speaker-studio.webp');
  }, { timeout: 3000 });

  // Switch to Text to image tab and click a text-to-image card -> clears auto-attached sample
  const t2iTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')].find(
    b => b.textContent?.includes('Text to image'),
  )!;
  expect(t2iTab).toBeTruthy();
  await act(async () => t2iTab.click());
  await flush();

  const t2iCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')].find(
    b => b.textContent?.includes('Product portrait'),
  )!;
  expect(t2iCard).toBeTruthy();
  await act(async () => t2iCard.click());
  await flush();
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();

  // Switch back to All image scenes, click the edit card again, and submit
  const allImageTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')].find(
    b => b.textContent?.includes('All image scenes'),
  )!;
  await act(async () => allImageTab.click());
  await flush();
  const editCardAgain = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')].find(
    b => b.textContent?.includes('From studio to living room'),
  )!;
  await act(async () => editCardAgain.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('speaker-studio.webp');
  }, { timeout: 3000 });

  const editor = getComposerEditor(container);
  expect(editor.textContent).toContain('Keep the speaker in place');

  // Verify immediate optimistic clear even while /turn request is still in-flight, and failure rollback
  let failFirstTurn = true;
  let releasePendingTurn!: () => void;
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/turn') && init?.method === 'POST') {
      if (failFirstTurn) {
        failFirstTurn = false;
        return new Response(JSON.stringify({ error: 'Transient network error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      await new Promise<void>(resolve => { releasePendingTurn = resolve; });
    }
    return origFetch(input, init);
  }) as any;

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  // Failed turn restores draft text & sample attachment cleanly
  await flush();
  expect(getComposerEditor(container).textContent).toContain('Keep the speaker in place');
  expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('speaker-studio.webp');

  // Now submit while /turn fetch stays in-flight: composer must clear immediately before response resolves
  let sendClickDone = false;
  let sendClickPromise!: Promise<void>;
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();
    sendClickPromise = Promise.resolve().then(() => { sendClickDone = true; });
    await sendClickPromise;
  });
  expect(sendClickDone).toBe(true);
  await vi.waitFor(() => {
    expect(getComposerEditor(container).textContent).toBe('');
    expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  }, { timeout: 2000 });
  expect(container.querySelector('.om-sa-followup-pill')).toBeNull();

  await act(async () => {
    releasePendingTurn();
    await flush();
  });

  expect(sentTurns).toHaveLength(1);
  expect(sentTurns[0].attachments.some((a: any) => a.id === '11111111-1111-4111-8111-111111111111')).toBe(true);
  expect(sentTurns[0].hiddenInstructions).toContain('scene="image-edit"');
  expect(sentTurns[0].hiddenInstructions).toContain('"assetId":"11111111-1111-4111-8111-111111111111"');
  expect(sentTurns[0].hiddenInstructions).toContain('opendesign_present(target="artifact", assetId=..., versionId=...)');
  expect(editor.textContent).toBe('');
  expect(container.querySelector('.om-sa-followup-pill')).toBeNull();
});

it('clamps out-of-range bounded numeric SSOT parameters on blur and emits clamped wire value', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="media"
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
  await flushMore();

  const topBar = container.querySelector('.om-sa-composer-top-bar')!;
  const videoModelTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Seedance 2.0')) as HTMLButtonElement;
  await act(async () => videoModelTrigger.click());
  await flush();
  const wanRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('Wan 2.2')) as HTMLButtonElement;
  await act(async () => wanRow.click());
  await flushMore();

  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('720p')) as HTMLButtonElement;
  await act(async () => paramTrigger.click());
  await flush();

  const advSummary = document.querySelector('details.om-sa-adv-params summary')!;
  await act(async () => advSummary.click());
  await flush();

  const framesInput = document.querySelector('[data-slot="input-number-group"] input[aria-label="Frames"]') as HTMLInputElement;
  expect(framesInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(framesInput, '999');
    framesInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
  await act(async () => {
    framesInput.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    framesInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await flush();
  expect(framesInput.value).toBe('161');

  await typeInComposer(getComposerEditor(container), 'Clamped Wan 2.2 render');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('model="fal:fal-ai/wan/v2.2-a14b/text-to-video"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"num_frames":161');
});

it('keeps Motion graphics inside video creation and separates its templates from AI Video', async () => {
  setupDesignStudioMocks({ extraVideoAssets: 24, assetPageFailures: 1 });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (isTemplateCatalogRequest(input)) {
      return Response.json({ next: null, items: [
        { id: 'demo', title: 'Demo', kind: 'prism', brand: 'Framer', uses: ['Product demo'], tags: [] },
      ] });
    }
    return originalFetch(input, init);
  };
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="media"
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
  await flushMore();

  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('media');
  expect(container.querySelector('.om-sa-mode-breadcrumb')).toBeNull();

  // The video workspace keeps its own engine picker and discovery filters.
  await act(async () => ([...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-bar button')]
    .find(el => el.textContent?.includes('AI Video'))!).click());
  await flush();
  const methodChoices = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Generation method"] button')];
  expect(methodChoices).toHaveLength(2);
  expect(methodChoices[0].textContent).toContain('Generate a video clip from your prompt.');
  expect(methodChoices[0].getAttribute('aria-pressed')).toBe('true');
  const motionChoice = methodChoices.find(el => el.textContent?.includes('Motion graphics'))!;
  expect(motionChoice.textContent).toContain('Create an editable animation. Adjust text and timing later.');
  await act(async () => motionChoice.click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Motion graphics');
  expect(container.querySelector('.om-sa-active-mode-pill')?.getAttribute('data-mode')).toBe('media');
  expect(container.textContent).toContain('Direct an editable Motion film');
  expect(container.querySelector('.om-sa-mode-breadcrumb')).toBeNull();
  const motionTabsText = container.querySelector('.om-sa-showcase-tabs')?.textContent ?? '';
  expect(motionTabsText).toContain('TOP 100 brands');
  expect(motionTabsText).not.toContain('AI Video & Seedance');
  expect(motionTabsText).not.toContain('All video');

  expect(container.querySelector('.om-sa-motion-tab')).toBeNull();
  const engineTrigger = [...container.querySelectorAll('.om-sa-composer-top-bar button')].find(
    b => b.textContent?.includes('Motion graphics'),
  ) as HTMLButtonElement;
  await act(async () => engineTrigger.click());
  await flush();
  const aiVideoChoice = [...document.querySelectorAll('[aria-label="Generation method"] button')].find(
    b => b.textContent?.includes('AI Video'),
  ) as HTMLButtonElement;
  expect(aiVideoChoice).toBeTruthy();
  await act(async () => aiVideoChoice.click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('AI Video');
  expect(container.textContent).toContain('Direct cinema shots');
  const videoTabsText = container.querySelector('.om-sa-showcase-tabs')?.textContent ?? '';
  expect(videoTabsText).toContain('All video');
  expect(videoTabsText).toContain('Cinema Studio');
  expect(videoTabsText).toContain('Seedance 2.5');
  expect(videoTabsText).not.toContain('TOP 100 brands');
  expect(videoTabsText).not.toContain('Motion graphics');

  expect(container.querySelector('.om-sa-mode-breadcrumb')).toBeNull();
  expect(container.querySelector('.om-sa-active-mode-pill')?.getAttribute('data-mode')).toBe('media');

  const assetTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')].find(
    tab => tab.textContent?.startsWith('Workspace Assets'),
  )!;
  await act(async () => assetTab.click());
  expect(assetTab.querySelector('.om-sa-tab-count')?.textContent).toBe('25');
  const videoCard = container.querySelector('.om-sa-showcase-grid .om-sa-showcase-card')!;
  expect(videoCard.textContent).toContain('Product Video');
  expect(videoCard.querySelector('[data-modality="video"] [data-thumbnail-loading]')).toBeTruthy();
  expect(videoCard.querySelector('video')).toBeNull();
  const loadMore = container.querySelector<HTMLButtonElement>('.om-sa-showcase-load-more button')!;
  expect(loadMore.textContent).toContain('Load more');
  await act(async () => loadMore.click());
  await flushMore();
  expect(loadMore.textContent).toContain('Retry');
  expect(videoCard.textContent).toContain('Product Video');
  await act(async () => loadMore.click());
  await flushMore();
  expect(container.querySelector('.om-sa-showcase-grid')?.textContent).toContain('Extra Video 24');
  expect(container.querySelector('.om-sa-showcase-load-more')).toBeNull();

  // HappyWan opens Motion Studio in video mode. Switching to Motion exposes its scene filters.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Clear mode"]')!.click());
  await flushMore();
  expect(container.querySelector('.om-sa-starter-grid')?.textContent).not.toContain('Motion graphics');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="happywan"]')!.click());
  await flushMore();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-composer-top-bar button')!.click());
  await flush();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Generation method"] button')]
    .find(el => el.textContent?.includes('Motion graphics'))!.click());
  await flushMore();
  expect(container.querySelector('.om-sa-composer-top-bar')).toBeNull();
  expect(container.querySelector('.om-sa-active-mode-pill')).toBeNull();
  expect(container.querySelectorAll('.om-sa-motion-tab')).toHaveLength(5);
  expect(container.querySelectorAll('.om-sa-showcase-tab')).toHaveLength(8);
});

it('embeds Motion Studio Editor in Super Agent without remounting on revision updates and supports selection attach + open-file', async () => {
  const MOTION_CHAT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  let currentMotionChat: SuperAgentChat = {
    id: MOTION_CHAT_ID,
    title: 'Motion Reel Edit',
    engine: 'codex',
    model: 'gpt-5',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [
      {
        id: 'mm1',
        role: 'user',
        text: 'Create an intro reel',
        createdAt: 1001,
      },
      {
        id: 'mm2',
        role: 'tool',
        text: 'openmotion_create_project: IntroReel',
        createdAt: 1002,
        toolEvent: {
          callId: 'mc1',
          tool: 'openmotion_create_project',
          label: 'Created Motion project',
          status: 'completed',
          summary: 'IntroReel',
          artifactId: 'motion:mproj-1',
          startedAt: 1002,
          finishedAt: 1003,
          fileOperations: [{ kind: 'modify', path: 'scenes/intro.html', artifactId: 'motion:mproj-1' }],
        },
      },
      {
        id: 'mm3',
        role: 'assistant',
        text: 'Created your **IntroReel** project.',
        createdAt: 1004,
      },
    ],
    artifacts: [
      {
        id: 'motion:mproj-1',
        kind: 'motion-project',
        title: 'IntroReel',
        subtitle: 'motion',
        projectId: 'mproj-1',
        revision: 'mrev-1',
        createdAt: 1003,
        updatedAt: 1003,
        presentedAt: 1003,
      },
    ],
    activeArtifactId: 'motion:mproj-1',
    approvals: [],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url === `${SUPER_AGENT_API}/chats/${MOTION_CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: currentMotionChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${MOTION_CHAT_ID}` && init?.method === 'PATCH') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      currentMotionChat = { ...currentMotionChat, ...body };
      return json({ conversation: currentMotionChat });
    }
    return baseFetch(input, init);
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={MOTION_CHAT_ID}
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
  await flush();

  // Open viewer via deliverable card primary action ("Open editor")
  const openEditorBtn = [...container.querySelectorAll('.om-sa-deliverable-btn[data-primary]')].find(
    b => b.textContent?.includes('Open editor'),
  ) as HTMLButtonElement;
  expect(openEditorBtn).toBeTruthy();
  await act(async () => openEditorBtn.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();
  }, { timeout: 5000 });

  const iframe = document.querySelector('.om-sa-viewer iframe') as HTMLIFrameElement;
  const src = iframe.getAttribute('src') ?? '';
  expect(src).toContain('project=mproj-1');
  expect(src).toContain('superAgent=1');
  expect(src).toContain('saBridge=');
  expect(src).not.toContain('projectList=collapsed');
  const bridgeToken = new URLSearchParams(src.split('?')[1].split('#')[0]).get('saBridge')!;
  expect(bridgeToken).toBeTruthy();

  const postedToIframe: unknown[] = [];
  Object.defineProperty(iframe, 'contentWindow', {
    configurable: true,
    value: {
      postMessage: (data: unknown) => {
        postedToIframe.push(data);
      },
    },
  });

  // Notify parent that iframe bridge is ready
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: { type: 'om:sa-motion-ready', token: bridgeToken, projectId: 'mproj-1' },
    }));
  });
  await flush();

  const emitMotionChat = async (next: SuperAgentChat) => {
    currentMotionChat = next;
    const listeners = MockEventSource.instances.at(-1)?.listeners.get('chat') ?? [];
    expect(listeners.length).toBeGreaterThan(0);
    await act(async () => {
      for (const listener of listeners) {
        listener(new MessageEvent('chat', { data: JSON.stringify(next) }));
      }
    });
    await flush();
  };

  await emitMotionChat({
    ...currentMotionChat,
    artifacts: [{ ...currentMotionChat.artifacts[0], revision: 'mrev-2', updatedAt: 3000 }],
    updatedAt: 3000,
  });
  expect(document.querySelector('.om-sa-viewer iframe')).toBe(iframe);

  // The embedded editor owns Attach to chat, even when a clip is selected.
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: {
        type: 'om:sa-motion-selection',
        token: bridgeToken,
        snapshot: {
          projectId: 'mproj-1',
          activeCompPath: 'scenes/intro.html',
          editingFile: 'scenes/intro.html',
          currentTime: 1.5,
          duration: 8,
          fps: 30,
          inPoint: null,
          outPoint: null,
          rangeSelection: null,
          domSelection: { label: 'Title Card', tagName: 'h1', selector: '#title-card', sourceFile: 'scenes/intro.html' },
          groupSelections: [],
          timelineClips: [{ id: 'clip-1', label: 'Title Card', start: 0, duration: 3 }],
          keyframeCount: 1,
          consoleErrors: [],
        },
      },
    }));
  });
  await flush();

  expect(document.querySelector('.om-sa-viewer button[aria-label="Attach selection"]')).toBeNull();
  expect(document.querySelector('.om-sa-viewer-toolbar')?.textContent).not.toContain('Title Card · 1.5s');

  // Receiving om:sa-motion-attach adds the selection chip into the composer
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: {
        type: 'om:sa-motion-attach',
        token: bridgeToken,
        kind: 'selection',
        sendImmediately: false,
        snapshot: {
          projectId: 'mproj-1',
          activeCompPath: 'scenes/intro.html',
          editingFile: 'scenes/intro.html',
          currentTime: 1.5,
          duration: 8,
          fps: 30,
          inPoint: null,
          outPoint: null,
          rangeSelection: null,
          domSelection: { label: 'Title Card', tagName: 'h1', selector: '#title-card', sourceFile: 'scenes/intro.html' },
          groupSelections: [],
          timelineClips: [{ id: 'clip-1', label: 'Title Card', start: 0, duration: 3 }],
          keyframeCount: 1,
          consoleErrors: [],
        },
      },
    }));
  });
  await flush();
  expect(container.querySelector('.om-sa-composer')?.textContent).toContain('Title Card · 1.5s');

  // Opening changed file for Motion project posts open-file command into iframe
  const changedFilePill = [...container.querySelectorAll('button')].find(
    b => b.textContent?.includes('scenes/intro.html'),
  ) as HTMLButtonElement | undefined;
  if (changedFilePill) {
    await act(async () => changedFilePill.click());
    await flush();
    expect(postedToIframe.some((m: any) => m?.command === 'open-file' && m?.filePath === 'scenes/intro.html')).toBe(true);
  }

  const closeViewer = container.querySelector<HTMLButtonElement>('.om-sa-viewer button[aria-label="Close viewer"]')!;
  await act(async () => closeViewer.click());
  expect(container.querySelector('.om-sa-viewer iframe')).toBeNull();

  await emitMotionChat({
    ...currentMotionChat,
    artifacts: [{ ...currentMotionChat.artifacts[0], presentedAt: 4000, updatedAt: 4000 }],
    updatedAt: 4000,
  });
  const automaticallyOpened = container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe')!;
  expect(automaticallyOpened.src).toContain('projectList=collapsed');

  await emitMotionChat({
    ...currentMotionChat,
    artifacts: [{ ...currentMotionChat.artifacts[0], presentedAt: 5000, updatedAt: 5000 }],
    updatedAt: 5000,
  });
  expect(container.querySelector('.om-sa-viewer iframe')).toBe(automaticallyOpened);
  expect(automaticallyOpened.src).toContain('projectList=collapsed');
});

it('enters the Slide deck and Document modules through Design Studio', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flushMore();

  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="design"]')!.click());
  await flushMore();
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')]
    .find(card => card.textContent?.trim() === 'Slide deck')!.click());
  await flushMore();

  expectDesignLandingModule('Slide deck');
  expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('Slide deck');
  expect(container.textContent).toContain('Series A Pitch Deck');

  // Return to creation home (new homeVisit) since dedicated Design Studio omits the composer Clear mode pill.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          homeVisit={2}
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
  await flushMore();

  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="design"]')!.click());
  await flushMore();
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')]
    .find(card => card.textContent?.trim() === 'Prototype')!.click());
  await flushMore();
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')]
    .find(tab => tab.textContent?.trim().startsWith('Document'))!.click());
  await flushMore();

  expectDesignLandingModule('Document');
  expect(container.querySelector('.om-sa-composer')?.textContent).toContain('A4 Portrait');
  expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('Document');
  expect(container.textContent).toContain('Executive Finance Report');
});

it('opens Research a topic with deliverable quick-switch, floating pills, skill pinning, and Design Studio auto-scaffolding', async () => {
  clearSuperAgentCache();
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const baseFetch = globalThis.fetch as any;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${SUPER_AGENT_API}/resources`) && url.includes('kind=design-skill')) {
      return new Response(
        JSON.stringify({
          counts: {},
          items: [
            { id: 'frontend-dev', kind: 'design-skill', title: 'Frontend Dev Skill', subtitle: 'prototype', scenario: 'prototype' },
            { id: 'research-decision-room', kind: 'design-skill', title: 'Research Decision Room', subtitle: 'document', scenario: 'document' },
          ],
          generatedAt: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return baseFetch(input, init);
  }) as any;

  const createProjectSpy = vi.spyOn(designClient, 'createProject').mockResolvedValue({
    project: {
      id: 'dproj-research-1',
      title: 'Sync engine decision room',
      scenario: 'prototype',
      entry: 'index.html',
      revision: 'rev-r1',
      createdAt: 1,
      updatedAt: 1,
    },
  } as any);

  const flushMore = async () => {
    await flush();
    await flush();
  };

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="research"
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
    await flushMore();

    const stripLabels = [...container.querySelectorAll('.om-sa-design-module-card')].map(el => el.textContent?.trim());
    expect(stripLabels).toEqual(['Visual Report', 'Decision Room', 'Research Deck', 'Briefing Memo']);
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Visual Report');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Balanced');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Charts & citations');

    // Open Research depth pill and select Deep dive
    const depthBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
      el => el.textContent?.includes('Balanced'),
    )!;
    await act(async () => depthBtn.click());
    await flushMore();
    const deepChoice = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(
      el => el.textContent?.includes('Deep dive'),
    )!;
    expect(deepChoice).toBeTruthy();
    await act(async () => deepChoice.click());
    await flushMore();
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Deep dive');

    // Switch deliverable quick-switch card to Decision Room -> filters to Decision Boards
    const decisionCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')].find(
      el => el.textContent?.includes('Decision Room'),
    )!;
    await act(async () => decisionCard.click());
    await flushMore();
    expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('Decision Boards');
    expect(container.textContent).toContain('Live Sales Telemetry');

    // Design Skills tab pins research-decision-room first
    const skillsTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')].find(
      el => el.textContent?.includes('Design Skills'),
    )!;
    await act(async () => skillsTab.click());
    await flushMore();
    const firstSkill = container.querySelector('.om-sa-showcase-grid')?.textContent ?? '';
    expect(firstSkill.indexOf('Research Decision Room')).toBeGreaterThan(-1);
    expect(firstSkill.indexOf('Research Decision Room')).toBeLessThan(firstSkill.indexOf('Frontend Dev Skill'));

    // Submit blank prompt -> delegates Design project creation to the Agent instead of eagerly pre-scaffolding
    await typeInComposer(getComposerEditor(container), 'Compare SQLite sync vs Postgres');
    await flushMore();
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"], .om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flushMore();

    expect(createProjectSpy).not.toHaveBeenCalled();
    expect(createdChats[0]?.body?.intent).toBe('research');
    expect(turnBodies[0]?.mode).toBe('research');
    expect(turnBodies[0]?.hiddenInstructions).toContain('Decision Room');
    expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="prototype"');
  } finally {
    createProjectSpy.mockRestore();
  }
});

it('opens Visualization with type quick-switch, Engine & Data pills, skill pinning, and delegates blank WebGL creation to the Agent', async () => {
  clearSuperAgentCache();
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const baseFetch = globalThis.fetch as any;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${SUPER_AGENT_API}/resources`) && url.includes('kind=design-skill')) {
      return new Response(
        JSON.stringify({
          counts: {},
          items: [
            { id: 'frontend-dev', kind: 'design-skill', title: 'Frontend Dev Skill', subtitle: 'prototype', scenario: 'prototype' },
            { id: 'd3-visualization', kind: 'design-skill', title: 'D3 Visualization', subtitle: 'live-artifact', scenario: 'live-artifact' },
          ],
          generatedAt: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return baseFetch(input, init);
  }) as any;

  const createProjectSpy = vi.spyOn(designClient, 'createProject').mockResolvedValue({
    project: {
      id: 'dproj-viz-1',
      title: '3D point cloud map',
      scenario: 'webgl',
      entry: 'index.html',
      revision: 'rev-v1',
      createdAt: 1,
      updatedAt: 1,
    },
  } as any);

  const flushMore = async () => {
    await flush();
    await flush();
  };

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="visualization"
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
    await flushMore();

    const stripLabels = [...container.querySelectorAll('.om-sa-design-module-card')].map(el => el.textContent?.trim());
    expect(stripLabels).toEqual(['KPI Dashboard', 'Chart & Graph', 'Infographic', 'Diagram & Map', '3D & WebGL']);
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('KPI Dashboard');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Interactive HTML & SVG');

    // Design Skills pins d3-visualization ahead of generic skills
    const skillsTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')].find(
      el => el.textContent?.includes('Design Skills'),
    )!;
    await act(async () => skillsTab.click());
    await flushMore();
    const firstSkill = container.querySelector('.om-sa-showcase-grid')?.textContent ?? '';
    expect(firstSkill.indexOf('D3 Visualization')).toBeGreaterThan(-1);
    expect(firstSkill.indexOf('D3 Visualization')).toBeLessThan(firstSkill.indexOf('Frontend Dev Skill'));

    // Click 3D & WebGL card -> updates engine to Canvas / WebGL & filters to 3D & WebGL templates
    const webglCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')].find(
      el => el.textContent?.includes('3D & WebGL'),
    )!;
    await act(async () => webglCard.click());
    await flushMore();
    expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('3D & WebGL');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Canvas / WebGL');
    expect(container.textContent).toContain('3D Shader Stage');

    // Submit blank prompt -> delegates WebGL project creation to the Agent instead of eagerly pre-scaffolding
    await typeInComposer(getComposerEditor(container), 'Build a 3D particle point-cloud explorer');
    await flushMore();
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"], .om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flushMore();

    expect(createProjectSpy).not.toHaveBeenCalled();
    expect(createdChats[0]?.body?.intent).toBe('visualization');
    expect(turnBodies[0]?.mode).toBe('visualization');
    expect(turnBodies[0]?.hiddenInstructions).toContain('3D & WebGL');
    expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="webgl"');
  } finally {
    createProjectSpy.mockRestore();
  }
});

it('switches Agent, model, thinking level across Antigravity/Claude/Codex and bookmarks favorites in the 3-column model picker', async () => {
  localStorage.removeItem('om.superAgent.favoriteModels.v1');
  localStorage.removeItem('om.superAgent.agentMemory.v1');
  const turnBodies: any[] = [];
  let chatCounter = 0;

  const multiAgents = [
    {
      id: 'antigravity',
      label: 'Antigravity',
      icon: 'antigravity',
      installed: true,
      auth: 'signed-in',
      checkedAt: '2026-11-24T00:00:00.000Z',
      models: [
        { id: 'gemini-4-neon', label: 'Gemini 4 Neon', source: 'cli', reasoning: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', source: 'cli', reasoning: ['low', 'medium', 'high'] },
      ],
    },
    {
      id: 'codex',
      label: 'Codex',
      icon: 'codex',
      installed: true,
      auth: 'signed-in',
      checkedAt: '2026-11-24T00:00:00.000Z',
      models: [
        { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', source: 'cli', reasoning: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'gpt-5.3', label: 'GPT-5.3', source: 'cli' },
      ],
    },
    {
      id: 'claude',
      label: 'Claude Code',
      icon: 'claude-code',
      installed: true,
      auth: 'signed-in',
      checkedAt: '2026-11-24T00:00:00.000Z',
      models: [
        { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', source: 'cli', reasoning: ['low', 'medium', 'high'] },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', source: 'cli' },
      ],
    },
  ];

  const json = (data: unknown) =>
    new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.startsWith('/cloud-api/settings/agents')) {
      return json({ agents: multiAgents, default: { agent: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' } });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: multiAgents,
          runnableAgentIds: ['antigravity', 'codex', 'claude'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      chatCounter += 1;
      const body = JSON.parse(String(init?.body || '{}'));
      return json({
        conversation: {
          id: `ffff0000-0000-0000-0000-00000000000${chatCounter}`,
          title: 'Model Picker Task',
          engine: body.engine ?? 'antigravity',
          model: body.model,
          reasoning: body.reasoning,
          permissionMode: 'on-request',
          createdAt: 1000,
          updatedAt: 1000,
          state: 'idle',
          messages: [],
          artifacts: [],
          approvals: [],
        },
      });
    }
    const turnMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/([^/]+)/turn$`));
    if (turnMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      return json({
        conversation: {
          id: turnMatch[1],
          title: 'Model Picker Task',
          engine: body.engine,
          model: body.model,
          reasoning: body.reasoning,
          permissionMode: 'on-request',
          createdAt: 1000,
          updatedAt: 2000,
          state: 'running',
          messages: [{ id: 'u-1', role: 'user', text: body.text, createdAt: 2000 }],
          artifacts: [],
          approvals: [],
        },
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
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
  await flush();
  await flush();

  // Trigger shows Antigravity's Gemini 4 Neon + High thinking badge
  const trigger = container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!;
  expect(trigger).toBeTruthy();
  expect(trigger.textContent).toContain('Gemini 4 Neon');
  expect(trigger.title).toContain('High');
  expect(trigger.getAttribute('aria-label')).toContain('High');

  // Open 3-column popover: Thinking level column is visible for Antigravity (not limited to Codex!)
  await act(async () => trigger.click());
  await flush();
  const thinkingOptions = [...document.querySelectorAll('.om-sa-model-thinking-option')].map(el => el.textContent?.trim());
  expect(thinkingOptions).toEqual(['Default', 'Low', 'Medium', 'High', 'Extra']);

  const codexTab = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Codex"]')!;
  expect(codexTab.querySelector('[data-mark="true"] img')?.getAttribute('src')).toContain('codex-mark');
  await act(async () => codexTab.click());
  await flush();
  const codexModel = [...document.querySelectorAll('.om-sa-model-row-main')].find(row => row.textContent?.includes('GPT-5.3 Codex'));
  expect(codexModel?.querySelector('[data-provider="codex"][data-mark="true"] img')?.getAttribute('src')).toContain('codex-mark');
  expect(document.querySelector('.om-sa-model-row-main [data-provider="openai"][data-monochrome="true"]')).not.toBeNull();

  // Open Favorites tab while empty -> one-click CTA bookmarks the active model (Gemini 4 Neon)
  const favTabInitial = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Favorites"]')!;
  expect(favTabInitial).toBeTruthy();
  await act(async () => favTabInitial.click());
  await flush();
  const emptyBookmarkCta = document.querySelector<HTMLButtonElement>('.om-sa-model-empty-cta')!;
  expect(emptyBookmarkCta).toBeTruthy();
  expect(emptyBookmarkCta.textContent).toContain('Bookmark Gemini 4 Neon');
  await act(async () => emptyBookmarkCta.click());
  await flush();
  expect(document.querySelector('.om-sa-model-empty-cta')).toBeNull();
  expect(document.querySelector('.om-sa-model-row-main')?.textContent).toContain('Gemini 4 Neon');
  expect(document.querySelector<HTMLButtonElement>('.om-sa-model-fav-btn')?.getAttribute('title')).toBe('Remove from favorites');

  // Switch left rail to Claude Code, search "Opus", pick Claude Opus 4.6 -> preserves compatible 'high' thinking level
  const claudeTab = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Claude Code"]')!;
  expect(claudeTab).toBeTruthy();
  await act(async () => claudeTab.click());
  await flush();

  const searchInput = document.querySelector<HTMLInputElement>('.om-sa-model-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(searchInput, 'Opus');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
  expect(document.querySelectorAll('.om-sa-model-row-main').length).toBe(1);

  const opusRow = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row-main')].find(
    el => el.textContent?.includes('Claude Opus 4.6'),
  )!;
  await act(async () => opusRow.click());
  await flush();

  // Thinking level column updates to Claude Opus 4.6 (Default, Low, Medium, High) and keeps High selected
  expect([...document.querySelectorAll('.om-sa-model-thinking-option')].map(el => el.textContent?.trim())).toEqual([
    'Default',
    'Low',
    'Medium',
    'High',
  ]);
  expect(document.querySelector('.om-sa-model-thinking-option[data-active]')?.textContent?.trim()).toBe('High');

  // Switch to Favorites tab -> click bookmarked Gemini 4 Neon -> pick Extra (xhigh) thinking level
  const favTab = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Favorites"]')!;
  await act(async () => favTab.click());
  await flush();
  const favNeonRow = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row-main')].find(
    el => el.textContent?.includes('Gemini 4 Neon'),
  )!;
  expect(favNeonRow).toBeTruthy();
  await act(async () => favNeonRow.click());
  await flush();

  const extraOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-thinking-option')].find(
    el => el.textContent?.trim() === 'Extra',
  )!;
  expect(extraOption).toBeTruthy();
  await act(async () => extraOption.click());
  await flush();

  // The compact picker exposes the reasoning level in its title and accessible name.
  expect(document.querySelector('.om-sa-model-grid')).toBeNull();
  expect(trigger.textContent).toContain('Gemini 4 Neon');
  expect(trigger.title).toContain('Extra');
  expect(trigger.getAttribute('aria-label')).toContain('Extra');

  await typeInComposer(getComposerEditor(container), 'Verify Antigravity Extra thinking');
  await flush();
  const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"], .om-sa-send-btn')!;
  await act(async () => sendBtn.click());
  await flush();
  await flush();

  expect(turnBodies[0]?.engine).toBe('antigravity');
  expect(turnBodies[0]?.model).toBe('gemini-4-neon');
  expect(turnBodies[0]?.reasoning).toBe('xhigh');
});

it('shows game validation failures in the step list without relying on an expanded output', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const rowResults = [
    { tool: 'openmotion_game_validate', outputPreview: '{"id":"old","passed":false,"diagnostics":[\n…' },
    { tool: 'openmotion_game_validate', validationPassed: false, outputPreview: 'Truncated MCP output' },
    { tool: 'openmotion_game_validate', outputPreview: '{"passed":true,"diagnostics":[]}' },
    { tool: 'other_tool', outputPreview: '{"passed":false}' },
  ];
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={{ ...sampleChat, state: 'idle', approvals: [], artifacts: [], messages: [
            { id: 'user', role: 'user', text: 'Validate game', createdAt: 1000 },
            ...rowResults.map((event, index) => ({
              id: `row-${index}`,
              role: 'tool' as const,
              text: event.tool,
              createdAt: 2000 + index,
              toolEvent: {
                ...event, callId: `call-${index}`,
                label: event.tool === 'other_tool' ? 'Other tool' : 'Validated game build',
                status: 'completed' as const, startedAt: 2000 + index,
              },
            })),
            { id: 'assistant', role: 'assistant', text: 'Done checking', createdAt: 3000 },
          ] }}
          busy={false}
          sending={false}
          engineLabel="Codex"
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    ));
    const toggle = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    if (toggle.getAttribute('aria-expanded') === 'false') await act(async () => toggle.click());
    const rows = [...container.querySelectorAll('.om-sa-tool-row')];
    expect(rows.map(row => row.querySelector('.om-sa-tool-label')?.textContent)).toEqual([
      'Game validation failed', 'Game validation failed', 'Validated game build', 'Other tool',
    ]);
    expect(rows.map(row => row.querySelector('.om-sa-tool-status')?.getAttribute('data-status'))).toEqual([
      'failed', 'failed', 'completed', 'completed',
    ]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('formats measured step durations without a minimum or a 60-second remainder', () => {
  expect(formatElapsedDuration(0)).toBe('<1ms');
  expect(formatElapsedDuration(1)).toBe('1ms');
  expect(formatElapsedDuration(8)).toBe('8ms');
  expect(formatElapsedDuration(119_999)).toBe('2m 0s');
});

it('folds intermediate progress notes into WorkLogSection, renders 16:9 game cover deliverable at turn bottom, and routes /motion-api/games links without file errors', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onOpenArtifactId = vi.fn();
  const onOpenWebUrl = vi.fn();
  const onOpenFilePath = vi.fn();
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={{
            ...sampleChat,
            id: 'tidepost-chat',
            intent: 'game',
            state: 'idle',
            projectDir: '/tmp/Library/Application Support/OpenDesign-dev/games/b0789372-b520-472b-acc9-ceca1dabeadf',
            lastTurnUsage: { totalTokens: 2_232_924 },
            approvals: [],
            artifacts: [
              {
                id: 'game:b0789372-b520-472b-acc9-ceca1dabeadf',
                kind: 'game-project',
                title: '潮汐邮差 · Tidepost',
                subtitle: 'platformer · Game Studio',
                projectId: 'b0789372-b520-472b-acc9-ceca1dabeadf',
                url: '/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html',
                revision: 'rev-tide',
                createdAt: 2000,
                updatedAt: 5000,
              },
            ],
            turnChangedFiles: {
              u1: [{ action: 'create', path: 'index.html', addedLines: 12, artifactId: 'game:b0789372-b520-472b-acc9-ceca1dabeadf' }],
            },
            messages: [
              { id: 'u1', role: 'user', text: '打造像素平台跳跃游戏', createdAt: 1000 },
              { id: 'a-mid', role: 'assistant', text: '我会用 OpenMotion Game Skill 先搭建跳跃物理。', createdAt: 1500, status: 'completed' },
              {
                id: 't1',
                role: 'tool',
                text: 'Updated game source files',
                createdAt: 2000,
                toolEvent: { callId: 'c1', tool: 'openmotion_game_write_files', label: 'Updated game source files', status: 'completed', startedAt: 2000 },
              },
              {
                id: 'a-final',
                role: 'assistant',
                text: '《潮汐邮差》已可试玩，支持点击 [开始游戏](/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html) 直接进入关卡，详见 [验收记录](</tmp/Library/Application Support/OpenDesign-dev/games/b0789372-b520-472b-acc9-ceca1dabeadf/design/verification.md>) 与 `openmotion-game/SKILL.md`。[开始游戏](/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html)',
                createdAt: 3000,
                status: 'completed',
              },
            ],
          }}
          busy={false}
          sending={false}
          engineLabel="GPT-5.4"
          onOpenArtifactId={onOpenArtifactId}
          onOpenWebUrl={onOpenWebUrl}
          onOpenFilePath={onOpenFilePath}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    ));

    const outerAssistantText = [...container.querySelectorAll('.om-sa-assistant-content')].map(el => el.textContent).join('\n');
    expect(outerAssistantText).not.toContain('先搭建跳跃物理');
    expect(outerAssistantText).toContain('《潮汐邮差》已可试玩');
    expect(outerAssistantText).toContain('验收记录');
    expect(outerAssistantText).toContain('openmotion-game/SKILL.md');
    expect(outerAssistantText).not.toContain('Application Support');

    const playLink = container.querySelector<HTMLAnchorElement>('.om-sa-assistant-content a[href$="/play/index.html"]')!;
    expect(playLink.className).toBe('om-sa-link');
    await act(async () => playLink.click());
    expect(onOpenWebUrl).toHaveBeenCalledWith('/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html');
    expect(onOpenFilePath).not.toHaveBeenCalled();

    const deliverable = container.querySelector('.om-sa-deliverable-card')!;
    expect(deliverable.getAttribute('data-wide-cover')).toBe('true');
    expect(deliverable.textContent).toContain('平台跳跃');
    expect(deliverable.textContent).not.toContain('HTML 游戏');
    expect(deliverable.textContent).not.toContain('Game Studio');
    expect(deliverable.textContent).toContain('开始试玩');

    expect(container.querySelector('.om-sa-turn-meta')?.textContent).not.toContain('2,232,924');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('shows building overlay only while the chat is actively running and defaults portrait game trials to mobile viewport', async () => {
  const { ArtifactBrowserPane } = await import('./ArtifactBrowserPane');
  const buildingGameId = '488898ce-e147-478a-8c5b-65ad17372f46';
  const portraitTemplateId = 'ace-archer-3d';

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (((url.includes('/motion-api/games') || url.includes('/cloud-api/games')) || url.includes('/api/games')) && !url.includes('/play/')) {
      return json({
        games: [
          {
            id: buildingGameId,
            title: '寒刹听雨',
            description: 'Rainy temple 3D boss duel',
            genre: 'casual',
            orientation: 'landscape',
            multiplayer: false,
            maxPlayers: 1,
            status: 'building',
            source: 'mine',
            playUrl: `/api/games/${buildingGameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-26T03:21:42.706Z',
            updatedAt: '2026-11-26T03:35:19.392Z',
          },
          {
            id: portraitTemplateId,
            title: 'Ace Archer',
            description: 'Portrait archer template',
            genre: 'shooter',
            orientation: 'portrait',
            multiplayer: false,
            maxPlayers: 1,
            status: 'published',
            source: 'template',
            playUrl: `/api/games/${portraitTemplateId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-25T00:00:00.000Z',
            updatedAt: '2026-11-25T00:00:00.000Z',
          },
        ],
      });
    }
    return json({});
  }) as typeof fetch;

  const buildingArtifact = {
    id: `game:${buildingGameId}`,
    kind: 'game-project' as const,
    title: '寒刹听雨 · 试玩',
    subtitle: 'casual · Game Studio',
    projectId: buildingGameId,
    scenario: 'landscape',
    revision: '2026-11-26T03:35:19.392Z',
    url: `/motion-api/games/${buildingGameId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 2000,
  };
  const portraitTemplateArtifact = {
    id: `game:${portraitTemplateId}`,
    kind: 'game-project' as const,
    title: 'Ace Archer',
    subtitle: 'shooter · Game Studio',
    projectId: portraitTemplateId,
    scenario: 'portrait',
    revision: '2026-11-25T00:00:00.000Z',
    url: `/motion-api/games/${portraitTemplateId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 1000,
  };

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const baseProps = {
    active: true,
    chatId: 'chat-stuck-building',
    artifacts: [buildingArtifact, portraitTemplateArtifact],
    openTabIds: [buildingArtifact.id, portraitTemplateArtifact.id],
    expanded: false,
    workspaceItems: [],
    onSelectTab: vi.fn(),
    onCloseTab: vi.fn(),
    onNewTab: vi.fn(),
    onOpenWebUrl: vi.fn(),
    onOpenArtifact: vi.fn(),
    onOpenResource: vi.fn(),
    onToggleExpand: vi.fn(),
    onClosePane: vi.fn(),
    onAttachArtifact: vi.fn(),
    onOpenInDesignStudio: vi.fn(),
    onOpenInMotionStudio: vi.fn(),
    onOpenInAssets: vi.fn(),
    onOpenInBrandKit: vi.fn(),
  };

  try {
    // 1. While chat is actively running, a `building` game shows the loading placeholder.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning={true} activeTabId={buildingArtifact.id} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).not.toBeNull();
    expect(container.querySelector(`iframe[title="${buildingArtifact.title}"]`)).toBeNull();

    // 2. Once the chat is idle, a workspace game left in `building` renders its playable iframe instead of hanging forever.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning={false} activeTabId={buildingArtifact.id} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).toBeNull();
    const buildingFrame = container.querySelector<HTMLIFrameElement>(`iframe[title="${buildingArtifact.title}"]`);
    expect(buildingFrame).not.toBeNull();
    expect(buildingFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('desktop');

    // 3. Switching to a portrait template trial defaults to the mobile (9:16) viewport automatically.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning={false} activeTabId={portraitTemplateArtifact.id} />
      </I18nProvider>,
    ));
    await flush();
    const portraitFrame = container.querySelector<HTMLIFrameElement>('iframe[title="Ace Archer"]');
    expect(portraitFrame).not.toBeNull();
    expect(portraitFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('mobile');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('keeps a remix copy playable without a preview overlay while the Agent edits it', async () => {
  const { ArtifactBrowserPane } = await import('./ArtifactBrowserPane');
  const copyId = 'copy-of-catch-goose';
  const scratchId = 'scratch-built-game';
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const card = (id: string, remixOf: string | null) => ({
    id, title: id, description: 'A game', genre: 'casual', orientation: 'landscape', multiplayer: false, maxPlayers: 1,
    status: 'building', source: 'mine', remixOf, playUrl: `/api/games/${id}/play/index.html`, plays: 0, likes: 0, dislikes: 0,
    createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z',
  });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if ((url.includes('/cloud-api/games') || url.includes('/api/games')) && !url.includes('/play/')) {
      return json({ games: [card(copyId, 'catch-goose-3d'), card(scratchId, null)] });
    }
    return json({});
  }) as typeof fetch;
  const artifact = (id: string) => ({
    id: `game:${id}`, kind: 'game-project' as const, title: id, subtitle: 'casual · Game Studio', projectId: id, scenario: 'landscape',
    revision: '2026-11-30T00:00:00.000Z', url: `/motion-api/games/${id}/play/index.html`, createdAt: 1000, updatedAt: 1000,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const baseProps = {
    active: true, chatId: 'chat-editing-copy', artifacts: [artifact(copyId), artifact(scratchId)],
    openTabIds: [`game:${copyId}`, `game:${scratchId}`], expanded: false, workspaceItems: [],
    onSelectTab: vi.fn(), onCloseTab: vi.fn(), onNewTab: vi.fn(), onOpenWebUrl: vi.fn(), onOpenArtifact: vi.fn(), onOpenResource: vi.fn(),
    onToggleExpand: vi.fn(), onClosePane: vi.fn(), onAttachArtifact: vi.fn(), onOpenInDesignStudio: vi.fn(), onOpenInMotionStudio: vi.fn(),
    onOpenInAssets: vi.fn(), onOpenInBrandKit: vi.fn(),
  };
  try {
    // With project files (a remix copy): the game stays playable and nothing is overlaid on it;
    // the Agent explains the edit in the conversation instead.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning activeTabId={`game:${copyId}`} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).toBeNull();
    expect(container.querySelector(`iframe[title="${copyId}"]`)).not.toBeNull();
    expect(container.querySelector('.om-sa-game-edit-progress')).toBeNull();
    expect(container.textContent).not.toContain('Play it now');

    // Without project files (built from a brief): the existing waiting state is unchanged.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning activeTabId={`game:${scratchId}`} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).not.toBeNull();
    expect(container.querySelector(`iframe[title="${scratchId}"]`)).toBeNull();
    expect(container.querySelector('.om-sa-game-edit-progress')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('keeps the game building overlay mounted while a chat is waiting on approval', async () => {
  clearSuperAgentCache();
  const waitingChatId = 'chat-waiting-approval-game';
  const buildingGameId = 'game-waiting-approval';
  const gameArtifact = {
    id: `game:${buildingGameId}`,
    kind: 'game-project' as const,
    title: 'Waiting Build Game',
    subtitle: 'casual · Game Studio',
    projectId: buildingGameId,
    scenario: 'landscape',
    revision: '2026-11-26T06:00:00.000Z',
    url: `/motion-api/games/${buildingGameId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 2000,
  };
  const waitingChat: SuperAgentChat = {
    ...sampleChat,
    id: waitingChatId,
    title: 'Waiting Build',
    intent: 'game',
    state: 'waiting',
    activeArtifactId: gameArtifact.id,
    artifacts: [gameArtifact],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes(`${SUPER_AGENT_API}/chats/${waitingChatId}`)) return Response.json({ conversation: waitingChat });
    if (url.includes(`${SUPER_AGENT_API}/chats`)) return Response.json({ conversations: [summarizeSuperAgentChat(waitingChat)] });
    if (((url.includes('/motion-api/games') || url.includes('/cloud-api/games')) || url.includes('/api/games')) && !url.includes('/play/')) {
      return Response.json({
        games: [
          {
            id: buildingGameId,
            title: 'Waiting Build Game',
            description: 'Building while waiting on generation approval',
            genre: 'casual',
            orientation: 'landscape',
            multiplayer: false,
            maxPlayers: 1,
            status: 'building',
            source: 'mine',
            playUrl: `/api/games/${buildingGameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-26T06:00:00.000Z',
            updatedAt: '2026-11-26T06:00:00.000Z',
          },
        ],
      });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={waitingChatId}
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
  await flush();

  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer .om-sa-game-draft-stage')).not.toBeNull();
  }, { timeout: 3000 });
  expect(document.querySelector(`.om-sa-viewer iframe[title="${gameArtifact.title}"]`)).toBeNull();
});

it('opens the Artifact Viewer publish panel directly from the game deliverable hero card and keeps Publish toggle synced', async () => {
  clearSuperAgentCache();
  resetGamePublishStore();
  const chatId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const gameId = 'gold-jar-publish-card';
  const gameArtifact: SuperAgentChat['artifacts'][number] = {
    id: `game:${gameId}`,
    kind: 'game-project',
    title: 'Gold Jar',
    subtitle: 'casual · Playable ad',
    playableAd: true,
    scenario: 'portrait',
    projectId: gameId,
    entry: 'index.html',
    url: `/motion-api/games/${gameId}/play/index.html`,
    createdAt: 1002,
    updatedAt: 1002,
  };
  const chat: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Gold Jar',
    intent: 'game',
    state: 'idle',
    approvals: [],
    messages: [
      { id: 'm1', role: 'user', text: 'Make a vertical pin-pulling gold jar game', createdAt: 1001 },
      {
        id: 'm2',
        role: 'tool',
        text: 'Created game',
        createdAt: 1002,
        toolEvent: {
          callId: 'c1',
          tool: 'openmotion_game_create',
          label: 'Create game',
          status: 'done',
          artifactId: gameArtifact.id,
        },
      },
      { id: 'm3', role: 'assistant', text: 'Gold Jar is ready.', createdAt: 1003 },
    ],
    artifacts: [gameArtifact],
    activeArtifactId: gameArtifact.id,
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(chat)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: chat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && init?.method === 'PATCH') {
      return json({ conversation: chat });
    }
    if (url === '/cloud-api/games') {
      return json({
        games: [
          {
            id: gameId,
            title: 'Gold Jar',
            description: 'Pin-pulling game',
            genre: 'casual',
            orientation: 'portrait',
            multiplayer: false,
            maxPlayers: 1,
            status: 'ready',
            source: 'mine',
            playUrl: `/motion-api/games/${gameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-27T00:00:00.000Z',
            updatedAt: '2026-11-27T00:00:00.000Z',
          },
        ],
      });
    }
    if (url === '/motion-api/settings/account') {
      return json({ state: 'signed-out' });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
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
    );
  });
  await flush();

  const cardPublishBtn = () => container.querySelector<HTMLButtonElement>('.om-sa-deliverable-card[data-layout="hero"] .om-sa-deliverable-publish-btn');
  const viewerPublishBtn = () => container.querySelector<HTMLButtonElement>('.om-sa-viewer .om-sa-publish-trigger');
  const publishPanel = () => container.querySelector('aside[aria-label="Publish panel"]');

  await vi.waitFor(() => expect(cardPublishBtn()).toBeTruthy());
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  expect(publishPanel()).toBeNull();
  expect(cardPublishBtn()?.getAttribute('aria-pressed')).toBe('false');

  // Click Publish on the hero deliverable card -> opens viewer AND publish panel immediately
  await act(async () => cardPublishBtn()!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(publishPanel()).toBeTruthy();
  }, { timeout: 3000 });
  expect(publishPanel()?.querySelector('[role="radio"][aria-label="itch.io"]')).toBeTruthy();
  expect(cardPublishBtn()?.getAttribute('aria-pressed')).toBe('true');
  expect(viewerPublishBtn()?.getAttribute('aria-pressed')).toBe('true');

  // Click Publish on the card again -> toggles publish panel closed, keeping both buttons in sync
  await act(async () => cardPublishBtn()!.click());
  expect(publishPanel()).toBeNull();
  expect(cardPublishBtn()?.getAttribute('aria-pressed')).toBe('false');
  expect(viewerPublishBtn()?.getAttribute('aria-pressed')).toBe('false');
});

it('handles mode switching, tab release, publish state cleanup, and session transitions without leaks or regressions', async () => {
  const GAME_CHAT_ID = '55555555-5555-5555-5555-555555555555';
  const CODING_CHAT_ID = '66666666-6666-6666-6666-666666666666';
  const deleteUrls: string[] = [];

  const gameChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Game Mode Build',
    intent: 'game',
    engine: 'codex',
    model: 'default',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [{ id: 'gm-1', role: 'user', text: 'Build arena game', createdAt: 1001 }],
    artifacts: [
      {
        id: 'game:arena-1',
        kind: 'game-project',
        projectId: 'arena-1',
        title: 'Arena One',
        url: '/motion-api/games/arena-1/play/index.html',
        createdAt: 1002,
        updatedAt: 1002,
        presentedAt: 1002,
      },
    ],
    activeArtifactId: 'game:arena-1',
    approvals: [],
  };
  const codingChat: SuperAgentChat = {
    id: CODING_CHAT_ID,
    title: 'Coding App Task',
    intent: 'coding',
    engine: 'codex',
    model: 'default',
    permissionMode: 'auto',
    createdAt: 1100,
    updatedAt: 2100,
    state: 'idle',
    messages: [{ id: 'cm-1', role: 'user', text: 'Fix API handler', createdAt: 1101 }],
    artifacts: [
      {
        id: 'design:cproj-1',
        kind: 'design-project',
        projectId: 'cproj-1',
        title: 'API Docs App',
        entry: 'index.html',
        revision: 'r1',
        url: '/motion-api/design/raw/cproj-1/index.html?rev=r1',
        createdAt: 1102,
        updatedAt: 1102,
        presentedAt: 1102,
      },
    ],
    activeArtifactId: 'design:cproj-1',
    approvals: [],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (init?.method === 'DELETE' && url.includes('/browser/')) {
      deleteUrls.push(url);
      return json({ closed: true });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/chats`)) {
      const path = new URL(url, 'http://localhost').pathname;
      if (path === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
        return json({
          conversations: [summarizeSuperAgentChat(gameChat), summarizeSuperAgentChat(codingChat)],
        });
      }
      if (path === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) {
        return json({ conversation: gameChat });
      }
      if (path === `${SUPER_AGENT_API}/chats/${CODING_CHAT_ID}`) {
        return json({ conversation: codingChat });
      }
    }
    if (url.includes('/games/arena-1/meta')) {
      return json({ id: 'arena-1', title: 'Arena One', source: 'mine', orientation: 'landscape', trailerUrl: null });
    }
    if (url.includes('/games/arena-1/preview-url')) {
      return json({ url: '/motion-api/games/arena-1/play/index.html' });
    }
    if (url.includes('/api/games/publish/wechat/status')) {
      return json({ state: 'signed-out' });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  let switchChat!: (id: string | null) => void;
  function Harness() {
    const [cid, setCid] = useState<string | null>(GAME_CHAT_ID);
    switchChat = setCid;
    return (
      <SuperAgentWorkspace
        active
        chatId={cid}
        onChatIdChange={next => setCid(next)}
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
    root.render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    );
  });
  await flush();

  // 1. Open the Game Studio viewer and use Publish on game:arena-1.
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('button[aria-label="Artifact Viewer"]')).toBeTruthy();
  }, { timeout: 3000 });
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Artifact Viewer"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-viewer')?.getAttribute('data-studio-mode')).toBe('game');
  }, { timeout: 3000 });
  const publishAction = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-actions button[aria-label="Publish"]')!;
  await act(async () => publishAction.click());
  await flush();
  expect(container.querySelector('aside[aria-label="Publish panel"]')).toBeTruthy();

  // Switch back to Preview before using the browser switcher capsule
  const previewTab = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-tab[data-tab-id="preview"]')!;
  await act(async () => previewTab.click());
  await flush();
  expect(container.querySelector('aside[aria-label="Publish panel"]')).toBeNull();

  // 2. Open New Tab and navigate to a local preview web page inside Game mode, then switch back to New Tab
  const switcher1 = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher1.click());
  await flush();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!.click());
  await flush();
  const searchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(searchInput, 'docs.example.com');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://docs.example.com/');
  }, { timeout: 3000 });

  // 3. Switch to New Tab view, open switcher, close background game tab -> closing background tab resets Publish state cleanly
  const switcher2 = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher2.click());
  await flush();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!.click());
  await flush();
  const switcherOnNewTab = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcherOnNewTab.click());
  await flush();
  const arenaCloseBtn = [...document.querySelectorAll('.om-sa-game-tab-row')]
    .find(row => row.textContent?.includes('Arena One'))!
    .querySelector<HTMLButtonElement>('.om-sa-game-tab-close')!;
  await act(async () => arenaCloseBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeTruthy();
  expect(container.querySelector('.om-sa-newtab')).toBeTruthy();

  // 4. Switching from Game chat to Coding chat resets studioMode to 'default' and releases open local preview web tabs
  await act(async () => {
    switchChat(CODING_CHAT_ID);
  });
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Artifact Viewer"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-viewer')?.getAttribute('data-studio-mode')).toBe('default');
  }, { timeout: 3000 });
  expect(deleteUrls.some(u => u.includes('/cloud-api/super-agent/browser/preview-'))).toBe(true);

  // 5. In default (non-game) mode, opening a web URL from New Tab creates a local preview tab without mutating chat.artifacts
  const defaultNewTabBtn = container.querySelector<HTMLButtonElement>('.om-sa-new-tab-btn')!;
  await act(async () => defaultNewTabBtn.click());
  await flush();
  const defaultSearchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(defaultSearchInput, 'https://vite.dev');
    defaultSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
    defaultSearchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://vite.dev/');
  }, { timeout: 3000 });

  // Clicking "New task" releases that default-mode local preview web tab cleanly
  deleteUrls.length = 0;
  const newTaskBtn = container.querySelector<HTMLButtonElement>('.om-sa-new-chat-btn')!;
  await act(async () => newTaskBtn.click());
  await flush();
  expect(deleteUrls.some(u => u.includes('/cloud-api/super-agent/browser/preview-'))).toBe(true);
});

it('preserves a standalone Game mode preview web tab across chatId creation (null -> uuid) without duplicating artifacts', async () => {
  const CREATED_CHAT_ID = '77777777-7777-7777-7777-777777777777';
  let createdChat: SuperAgentChat | null = null;
  let capturedEndpointBefore: string | null = null;

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      createdChat = {
        id: CREATED_CHAT_ID,
        title: 'Game Ref Chat',
        intent: 'game',
        engine: 'codex',
        model: 'default',
        permissionMode: 'auto',
        createdAt: 1000,
        updatedAt: 1000,
        state: 'running',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CREATED_CHAT_ID}/turn` && init?.method === 'POST') {
      createdChat = {
        ...createdChat!,
        state: 'idle',
        messages: [{ id: 'u-1', role: 'user', text: 'Build something inspired by this site', createdAt: 1005 }],
      };
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CREATED_CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: createdChat ? [summarizeSuperAgentChat(createdChat)] : [] });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  window.history.replaceState(null, '', '/agent?mode=game');
  function Harness() {
    const [cid, setCid] = useState<string | null>(null);
    return (
      <SuperAgentWorkspace
        active
        requestedMode="game"
        chatId={cid}
        onChatIdChange={next => setCid(next)}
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
    root.render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    );
  });
  await flush();

  // Open viewer via a template card, then open a standalone web tab from New Tab
  const playBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover')!;
  await act(async () => playBtn.click());
  await flush();
  const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher.click());
  await flush();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!.click());
  await flush();
  const searchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(searchInput, 'https://phaser.io');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    const browserEl = container.querySelector('[data-testid="mock-web-browser"]');
    expect(browserEl?.textContent).toContain('https://phaser.io/');
    capturedEndpointBefore = browserEl?.getAttribute('data-endpoint') ?? null;
  }, { timeout: 3000 });
  expect(capturedEndpointBefore).toContain('/cloud-api/super-agent/browser/preview-');

  // Now send a prompt to create the chat -> chatId transitions null -> CREATED_CHAT_ID
  const input = getComposerEditor(container);
  await typeInComposer(input, 'Build something inspired by this site');
  const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  await act(async () => sendBtn.click());
  await vi.waitFor(async () => {
    await flush();
    expect(createdChat).not.toBeNull();
  }, { timeout: 3000 });

  const endpointAfter = container.querySelector('[data-testid="mock-web-browser"]')?.getAttribute('data-endpoint');
  expect(endpointAfter).toBe(capturedEndpointBefore);
  expect(createdChat!.artifacts).toHaveLength(0);
});

it('keeps background SSE connected while a running chat is hidden (e.g. visiting Settings) and refreshes fresh state on return', async () => {
  clearSuperAgentCache();
  const runningChatId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  let serverChat: SuperAgentChat = {
    ...sampleChat,
    id: runningChatId,
    title: 'Background Game Task',
    intent: 'game',
    state: 'running',
    approvals: [],
    turnActivity: { phase: 'thinking', label: 'Codex', startedAt: 1000, updatedAt: 1000 },
    messages: [{ id: 'u1', role: 'user', text: 'Build a game', createdAt: 1000 }],
    artifacts: [],
  };

  let chatFetchCount = 0;
  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(serverChat)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${runningChatId}` && (!init?.method || init.method === 'GET')) {
      chatFetchCount += 1;
      return json({ conversation: serverChat });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  const renderProps = (active: boolean, chatId: string | null) => (
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace
        active={active}
        chatId={chatId}
        onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()}
        onOpenMotionProject={vi.fn()}
        onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()}
        onOpenAgentSettings={vi.fn()}
        onOpenMcp={vi.fn()}
      />
    </I18nProvider>
  );

  await act(async () => root.render(renderProps(true, runningChatId)));
  await flush();
  expect(chatFetchCount).toBeGreaterThanOrEqual(1);
  const fetchesBeforeSettings = chatFetchCount;
  const esCountWhileActive = MockEventSource.instances.length;

  // Navigate to Settings: active becomes false and route chatId becomes null, while task is still running.
  await act(async () => root.render(renderProps(false, null)));
  await flush();

  // Verify an EventSource targeting the running chat stays registered while hidden.
  expect(MockEventSource.instances.length).toBeGreaterThan(esCountWhileActive);
  const hiddenSse = MockEventSource.instances.at(-1)!;
  expect(hiddenSse.url).toContain(`/chats/${runningChatId}/events`);
  expect(hiddenSse.closed).toBe(false);

  // Dispatch a live SSE frame while hidden to prove the background view updates without re-entering the route.
  serverChat = {
    ...serverChat,
    state: 'idle',
    turnActivity: undefined,
    updatedAt: 2000,
    messages: [
      ...serverChat.messages,
      { id: 'a1', role: 'assistant', text: 'Game finished in background.', createdAt: 2000 },
    ],
  };
  await act(async () => {
    for (const fn of hiddenSse.listeners.get('chat') ?? []) {
      fn({ data: JSON.stringify(serverChat) } as MessageEvent);
    }
  });
  expect(container.textContent).toContain('Game finished in background.');

  // Return to Super Agent: must also fetch fresh state (bypassing stale cache).
  await act(async () => root.render(renderProps(true, runningChatId)));
  await flush();
  expect(chatFetchCount).toBeGreaterThan(fetchesBeforeSettings);
  expect(container.textContent).toContain('Game finished in background.');
});

it('displays localized reasoning level in the model picker trigger including before model metadata loads', async () => {
  clearSuperAgentCache();
  const chatId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const chatWithReasoning: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Reasoning display test',
    engine: 'codex',
    model: 'custom-reasoning-model',
    reasoning: 'medium',
    state: 'idle',
    approvals: [],
    messages: [{ id: 'u1', role: 'user', text: 'Hello', createdAt: 1000 }],
    artifacts: [],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(chatWithReasoning)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: chatWithReasoning });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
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
    );
  });
  await flush();

  const zhBadge = container.querySelector<HTMLElement>('.om-sa-model-trigger-sub[data-tone="reasoning"]');
  expect(zhBadge).toBeTruthy();
  expect(zhBadge?.textContent).toBe('中等');
});

it('opens inline 3D and audio library asset links in native 3D and audio viewers instead of WebBrowser', async () => {
  clearSuperAgentCache();
  const chatId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const audioArtifact: SuperAgentArtifact = {
    id: 'asset:bgm-1:v1',
    kind: 'asset-audio',
    title: 'Pond BGM',
    subtitle: 'audio',
    assetId: 'bgm-1',
    versionId: 'v1',
    url: '/motion-api/assets/bgm-1/versions/v1/file',
    downloadUrl: '/motion-api/assets/bgm-1/versions/v1/file?download=1',
    createdAt: 1000,
    updatedAt: 1000,
  };
  const chatWithAssetLinks: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Duck game assets',
    state: 'idle',
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Create duck assets', createdAt: 1000 },
      {
        id: 'a1',
        role: 'assistant',
        text: 'Ready: [3D Duck](/motion-api/assets/duck-3d/versions/v1/media) and [Pond BGM](/motion-api/assets/bgm-1/versions/v1/media).',
        createdAt: 1500,
      },
    ],
    artifacts: [audioArtifact],
    activeArtifactId: undefined,
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(chatWithAssetLinks)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: chatWithAssetLinks });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && init?.method === 'PATCH') {
      return json({ conversation: chatWithAssetLinks });
    }
    if (url.endsWith('/phase1/call') && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body ?? '{}')) as {
        name?: string;
        arguments?: { action?: string; assetId?: string };
      };
      if (payload.name === 'openmotion_assets_use' && payload.arguments?.action === 'get' && payload.arguments?.assetId === 'duck-3d') {
        return json({
          asset: {
            id: 'duck-3d',
            name: '3D Duck Model',
            modality: '3d',
            currentVersionId: 'v1',
            createdAt: 1000,
            updatedAt: 1000,
            versions: [{
              id: 'v1',
              assetId: 'duck-3d',
              modality: '3d',
              source: 'generated',
              model: 'tripo',
              filename: 'duck.glb',
              mimeType: 'model/gltf-binary',
              bytes: 1024,
              createdAt: 1000,
            }],
          },
        });
      }
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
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
    );
  });
  await flush();

  const links = [...container.querySelectorAll<HTMLAnchorElement>('.om-sa-link')];
  const duckLink = links.find(link => link.textContent?.includes('3D Duck'));
  const bgmLink = links.find(link => link.textContent?.includes('Pond BGM'));
  expect(duckLink).toBeTruthy();
  expect(bgmLink).toBeTruthy();

  await act(async () => {
    duckLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flush();
  await flush();

  // Inline media links open in the centered SupportingAssetLightbox aligned with SupportingAssetsSection.
  expect(document.querySelector('.om-sa-lightbox-popup .om-game-preview-inspector')).not.toBeNull();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  expect(container.querySelector('.om-sa-web-stage')).toBeNull();

  // Clicking "Open in Viewer" inside the lightbox hands off to the split ArtifactBrowserPane on demand.
  const openInViewerBtn = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-lightbox-actions button')].find(
    btn => btn.textContent?.includes('Open in Viewer'),
  );
  expect(openInViewerBtn).toBeTruthy();
  await act(async () => {
    openInViewerBtn!.click();
  });
  await flush();
  expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();
  expect(container.querySelector('.om-sa-viewer .om-game-preview-inspector')).not.toBeNull();

  // Clicking an inline audio link opens the compact audio lightbox without hijacking the viewer pane.
  await act(async () => {
    bgmLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flush();

  const audio = document.querySelector<HTMLAudioElement>('.om-sa-lightbox-popup--audio .om-sa-audio-row audio');
  expect(audio).not.toBeNull();
  expect(audio?.getAttribute('src')).toBe('/motion-api/assets/bgm-1/versions/v1/file');
  expect(container.querySelector('.om-sa-web-stage')).toBeNull();
});

it('reloads a cloud deep link when the signed-in account identity is established during the initial chat GET', async () => {
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('unknown');
  setPrivateSwrIdentity(null);
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
  });

  const fallback = globalThis.fetch;
  const chatUrl = `${SUPER_AGENT_API}/chats/${CHAT_ID}`;
  let finishFirstGet!: (response: Response) => void;
  const firstGet = new Promise<Response>(resolve => { finishFirstGet = resolve; });
  let chatGets = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (/\/account\/summary(?:\?|$)/.test(String(input))) {
      return Response.json({ authenticated: true, user: { id: 'test-user' }, activeWorkspace: { id: 'test-workspace' }, billing: { plan: 'free' } });
    }
    if (String(input) === chatUrl && init?.method === 'GET' && ++chatGets === 1) return firstGet;
    return fallback(input, init);
  });

  const onChatIdChange = vi.fn();
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={CHAT_ID} onChatIdChange={onChatIdChange}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();
  expect(chatGets).toBe(1);
  const originalStream = MockEventSource.instances.at(-1)!;

  // The authenticated document starts with auth hint "unknown"; the account summary
  // establishes its cache identity while the successful owner GET is still in flight.
  await act(async () => {
    setCloudAuthHint('authenticated');
    expect(setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' })).toBe(true);
    // Resolve the HTTP response in the same turn as the identity change, without
    // relying on the account-changed event or an already completed effect cleanup.
    finishFirstGet(Response.json({ conversation: sampleChat }));
  });
  await flush();

  expect(container.textContent).toContain('Build me a playable neon game');
  expect(container.textContent).not.toContain('Could not load conversation');
  expect(chatGets).toBe(2);
  expect(originalStream.closed).toBe(true);
  expect(onChatIdChange).not.toHaveBeenCalled();

  // Account notifications also retire the current session generation before its
  // identity is re-verified, even if the scope string has not changed yet.
  const hydratedStream = MockEventSource.instances.at(-1)!;
  await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
  await flush();
  expect(chatGets).toBe(3);
  expect(hydratedStream.closed).toBe(true);
  expect(MockEventSource.instances.at(-1)).not.toBe(hydratedStream);
});

it.each(['before', 'after'])('keeps the conversation readable when a successful SSE snapshot arrives %s a failed initial GET', async order => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  let finishGet!: (response: Response) => void;
  const initialGet = new Promise<Response>(resolve => { finishGet = resolve; });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'GET' ? initialGet : fallback(input, init));

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={CHAT_ID} onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();
  const receiveSnapshot = async () => {
    const stream = MockEventSource.instances.at(-1)!;
    await act(async () => {
      for (const listener of stream.listeners.get('chat') ?? []) {
        listener({ data: JSON.stringify(sampleChat) } as MessageEvent);
      }
    });
  };
  if (order === 'before') {
    await receiveSnapshot();
    expect(container.textContent).toContain('Build me a playable neon game');
    expect(container.textContent).not.toContain('Loading conversation');
  }
  await act(async () => finishGet(Response.json({ error: 'Unavailable' }, { status: 503 })));
  await flush();
  if (order === 'after') {
    expect(container.textContent).toContain('Could not load conversation');
    await receiveSnapshot();
  }
  expect(container.textContent).not.toContain('Could not load conversation');
  expect(container.textContent).toContain('Build me a playable neon game');
});

it.each(['restores', 'route change', 'hidden', 'sign-out', 'failed read', 'missing artifact', 'close viewer'])('handles pending viewer revalidation: %s', async scenario => {
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('unknown');
  setPrivateSwrIdentity(null);
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
  });

  const fallback = globalThis.fetch;
  let finishRead!: (response: Response) => void;
  const scopedRead = new Promise<Response>(resolve => { finishRead = resolve; });
  let chatGets = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'GET' && ++chatGets === 2) return scopedRead;
    return fallback(input, init);
  });
  const props = { onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(), onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  const render = (chatId: string | null, active = true) => act(async () => root.render(
    <I18nProvider initialLocale="en"><SuperAgentWorkspace active={active} chatId={chatId} {...props} /></I18nProvider>,
  ));
  await render(CHAT_ID);
  await flush();
  expect(container.textContent).toContain('Build me a playable neon game');
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Artifact Viewer"]')!.click());
  await flush();
  const selectedTab = () => container.querySelector('.om-sa-viewer-tabs [role="tab"][aria-selected="true"]')?.textContent;
  expect(selectedTab()).toContain('Neon Arcade');

  await act(async () => {
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' });
  });
  await flush();
  expect(chatGets).toBe(2);
  // Revalidate under the established scope rather than display the old snapshot.
  expect(container.textContent).not.toContain('Build me a playable neon game');
  expect(container.querySelector('.om-sa-viewer')).not.toBeNull();
  if (scenario === 'route change') await render(null);
  if (scenario === 'hidden') await render(CHAT_ID, false);
  if (scenario === 'sign-out') await act(async () => {
    setPrivateSwrIdentity(null);
    dispatchCloudSignOutAccountChanged();
  });
  if (scenario === 'close viewer') {
    const close = container.querySelector<HTMLButtonElement>('[aria-label="Close viewer"]');
    expect(close).not.toBeNull();
    await act(async () => close!.click());
  }
  if (['route change', 'hidden', 'sign-out', 'close viewer'].includes(scenario)) {
    await flush();
    expect(container.querySelector('.om-sa-viewer')).toBeNull();
  }
  await act(async () => finishRead(scenario === 'failed read'
    ? Response.json({ error: 'Unavailable' }, { status: 503 })
    : Response.json({ conversation: scenario === 'missing artifact'
      ? { ...sampleChat, artifacts: [], activeArtifactId: undefined }
      : sampleChat })));
  await flush();
  if (scenario === 'restores') {
    expect(container.textContent).toContain('Build me a playable neon game');
    expect(container.textContent).not.toContain('Could not load conversation');
    expect(selectedTab()).toContain('Neon Arcade');
  } else {
    expect(container.querySelector('.om-sa-viewer')).toBeNull();
  }
});

it('does not restart a hidden running conversation when its initial cache owner is established', async () => {
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('unknown');
  setPrivateSwrIdentity(null);
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
  });
  const fallback = globalThis.fetch;
  let chatGets = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'GET') chatGets++;
    return fallback(input, init);
  });
  const props = { chatId: CHAT_ID, onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(), onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  const render = (active: boolean) => act(async () => root.render(
    <I18nProvider initialLocale="en"><SuperAgentWorkspace active={active} {...props} /></I18nProvider>,
  ));
  await render(true);
  await flush();
  await render(false);
  await flush();
  const backgroundStream = MockEventSource.instances.at(-1)!;
  const getsBefore = chatGets;
  expect(backgroundStream.closed).toBe(false);
  await act(async () => {
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' });
  });
  await flush();
  expect(chatGets).toBe(getsBefore);
  expect(backgroundStream.closed).toBe(true);
  expect(MockEventSource.instances.filter(instance => !instance.closed)).toEqual([]);
});

it('clears an initial HTTP load error on a successful visibility resync', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  let chatGets = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'GET' && ++chatGets === 1) {
      return Response.json({ error: 'Unavailable' }, { status: 503 });
    }
    return fallback(input, init);
  });
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={CHAT_ID} onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();
  expect(container.textContent).toContain('Could not load conversation');
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await flush();
  expect(chatGets).toBe(2);
  expect(container.textContent).toContain('Build me a playable neon game');
  expect(container.textContent).not.toContain('Could not load conversation');
});

it('closes the private chat and its SSE stream when the visitor signs out in place', async () => {
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    setCloudAuthHint(null);
  });
  setCloudAuthHint('authenticated');

  const chatRequests: string[] = [];
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) chatRequests.push(url);
    return fallback(input, init);
  });

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={CHAT_ID} onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();

  // Signed in: the private conversation renders and its SSE subscription is live.
  expect(container.textContent).toContain('Build me a playable neon game');
  const stream = MockEventSource.instances.at(-1)!;
  expect(stream.closed).toBe(false);

  // In-place sign-out while the conversation route stays mounted.
  const requestsBeforeSignOut = chatRequests.length;
  await act(async () => {
    dispatchCloudSignOutAccountChanged();
  });
  await flush();

  // The stream is closed and the conversation is gone: no reconnecting EventSource and no resync GET.
  expect(stream.closed).toBe(true);
  expect(container.textContent).not.toContain('Build me a playable neon game');
  expect(MockEventSource.instances.filter(instance => !instance.closed)).toEqual([]);
  expect(chatRequests.length).toBe(requestsBeforeSignOut);
});

it('syncs requestedGameId on feed Next switch and clears it when closing the game viewer', async () => {
  const onRequestedGameIdChange = vi.fn();
  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/motion-api/games') || url.includes('/cloud-api/games')) {
      return jsonResponse({ games: [] });
    }
    return baseFetch(input, init);
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="game"
          requestedGameId="community-little-prince"
          onRequestedGameIdChange={onRequestedGameIdChange}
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
  await flush();
  await flush();

  const viewer = container.querySelector('.om-sa-viewer');
  expect(viewer).toBeTruthy();

  // Clicking Next game in the feed rail notifies the router callback with the newly active game id.
  const nextBtn = viewer?.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Next game"]')!;
  expect(nextBtn).toBeTruthy();
  onRequestedGameIdChange.mockClear();
  await act(async () => nextBtn.click());
  await flush();
  expect(onRequestedGameIdChange).toHaveBeenCalled();
  const switchedId = onRequestedGameIdChange.mock.calls.at(-1)?.[0];
  expect(typeof switchedId).toBe('string');
  expect(switchedId).not.toBe('community-little-prince');

  // Closing the viewer clears the `?game=` URL parameter cleanly.
  const closeBtn = viewer?.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!;
  expect(closeBtn).toBeTruthy();
  onRequestedGameIdChange.mockClear();
  await act(async () => closeBtn.click());
  await flush();
  expect(onRequestedGameIdChange).toHaveBeenCalledWith(null);
});

it('resets to neutral Super Agent mode instead of forcing game mode on in-page new chat and active chat deletion', async () => {
  const onChatIdChange = vi.fn();
  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith(`/super-agent/chats/${CHAT_ID}`) && init?.method === 'DELETE') {
      return new Response(JSON.stringify({ deleted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return baseFetch(input, init);
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          requestedMode={null}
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
  await flush();
  await flush();

  // Clicking in-page New task resets to neutral mode (`null`), not `'game'`.
  const newChatBtn = container.querySelector<HTMLButtonElement>('button.om-sa-new-chat-btn')!;
  expect(newChatBtn).toBeTruthy();
  onChatIdChange.mockClear();
  await act(async () => newChatBtn.click());
  await flush();
  expect(onChatIdChange).toHaveBeenCalledWith(null, false, null);

  // Deleting the active conversation from the sidebar requires confirmation and then falls back to neutral mode (`null`) (OPEND-8510).
  const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Conversation actions"]')!;
  expect(moreBtn).toBeTruthy();
  onChatIdChange.mockClear();
  await act(async () => moreBtn.click());
  await flush();
  const deleteMenuItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    item => item.textContent?.includes('Delete conversation'),
  )!;
  expect(deleteMenuItem).toBeTruthy();
  await act(async () => deleteMenuItem.click());
  await flush();
  // Confirmation dialog must be shown before deleting.
  expect(onChatIdChange).not.toHaveBeenCalled();
  const confirmDeleteBtn = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    btn => btn.textContent?.trim() === 'Delete',
  )!;
  expect(confirmDeleteBtn).toBeTruthy();
  await act(async () => confirmDeleteBtn.click());
  await flush();
  expect(onChatIdChange).toHaveBeenCalledWith(null, true, null);
});

it('resolves a followed building placeholder through the collapse map when returning to the finished game', async () => {
  clearSuperAgentCache();
  onTestFinished(() => {
    writeBuildWait(null);
  });

  const chatId = 'chat-build-wait-collapse-after-follow';
  const followedGameId = 'game-followed-collapsed';
  const trailingGameId = 'game-trailing-fallback';
  const stalePlaceholder: SuperAgentArtifact = {
    id: `game:${followedGameId}@1`,
    kind: 'game-project',
    title: 'Initial Draft',
    subtitle: 'casual · Game Studio',
    projectId: followedGameId,
    scenario: 'portrait',
    revision: '2026-12-09T14:11:54.745Z',
    playableRevision: '1',
    buildPhase: 'building',
    url: `/motion-api/games/${followedGameId}/play/index.html?revision=1`,
    createdAt: 1_000,
    updatedAt: 1_000,
  };
  const finishedReplacement: SuperAgentArtifact = {
    id: `game:${followedGameId}@4`,
    kind: 'game-project',
    title: 'Finished Fruit Stack',
    subtitle: 'casual · Game Studio',
    projectId: followedGameId,
    scenario: 'portrait',
    revision: '2026-12-09T14:19:05.225Z',
    playableRevision: '4',
    buildPhase: 'ready',
    url: `/motion-api/games/${followedGameId}/play/index.html?revision=4`,
    createdAt: 2_000,
    updatedAt: 2_000,
    presentedAt: 2_000,
  };
  const trailingProject: SuperAgentArtifact = {
    id: `game:${trailingGameId}@7`,
    kind: 'game-project',
    title: 'Trailing Other Game',
    subtitle: 'casual · Game Studio',
    projectId: trailingGameId,
    scenario: 'portrait',
    revision: '2026-12-09T14:19:05.274Z',
    playableRevision: '7',
    buildPhase: 'ready',
    url: `/motion-api/games/${trailingGameId}/play/index.html?revision=7`,
    createdAt: 2_100,
    updatedAt: 2_100,
    presentedAt: 2_100,
  };
  const completedChat: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Finished Fruit Stack',
    intent: 'game',
    state: 'idle',
    // Active tab is the trailing project so openTabs.at(-1) differs from finishedReplacement.
    activeArtifactId: trailingProject.id,
    artifacts: [stalePlaceholder, finishedReplacement, trailingProject],
    messages: [
      { id: 'u1', role: 'user', text: 'Build a fruit stack game', createdAt: 500 },
      { id: 'a1', role: 'assistant', text: 'Done.', createdAt: 2_200, status: 'completed' },
    ],
  };

  // Player previously followed the versioned building placeholder before it collapsed into @4.
  writeBuildWait({
    chatId,
    artifactId: stalePlaceholder.id,
    title: 'Initial Draft',
    startedAt: 500,
    phase: 'building',
    playedWhileWaiting: true,
    updatedAt: 1_000,
  });

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes(`${SUPER_AGENT_API}/chats/${chatId}`)) return Response.json({ conversation: completedChat });
    if (url.includes(`${SUPER_AGENT_API}/chats`)) return Response.json({ conversations: [summarizeSuperAgentChat(completedChat)] });
    if ((url.includes('/motion-api/games') || url.includes('/api/games')) && !url.includes('/play/')) {
      return Response.json({
        games: [
          {
            id: followedGameId,
            title: 'Finished Fruit Stack',
            description: 'Tile stack game',
            genre: 'casual',
            orientation: 'portrait',
            multiplayer: false,
            maxPlayers: 1,
            status: 'ready',
            source: 'mine',
            playUrl: `/api/games/${followedGameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-12-09T14:11:54.745Z',
            updatedAt: '2026-12-09T14:19:05.225Z',
          },
          {
            id: trailingGameId,
            title: 'Trailing Other Game',
            description: 'Second game',
            genre: 'casual',
            orientation: 'portrait',
            multiplayer: false,
            maxPlayers: 1,
            status: 'ready',
            source: 'mine',
            playUrl: `/api/games/${trailingGameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-12-09T14:12:05.000Z',
            updatedAt: '2026-12-09T14:19:05.274Z',
          },
        ],
      });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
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
    );
  });
  await flush();
  await flush();

  // Build-wait record resolved the superseded @1 placeholder to @4 and updated to ready + final title.
  expect(readBuildWait()).toMatchObject({
    chatId,
    artifactId: finishedReplacement.id,
    phase: 'ready',
    title: 'Finished Fruit Stack',
  });

  // Banner is shown because the viewer currently displays the trailing project, not the followed game.
  const bannerAction = document.querySelector<HTMLButtonElement>('.om-sa-build-wait-banner .om-sa-build-wait-banner-action');
  expect(bannerAction).not.toBeNull();

  await act(async () => {
    bannerAction!.click();
  });
  await flush();

  // Returning to the build selects finishedReplacement (@4), not openTabs.at(-1) (trailingProject), and clears the banner.
  expect(container.querySelector('iframe[title="Finished Fruit Stack"]')).not.toBeNull();
  expect(container.querySelector('iframe[title="Trailing Other Game"]')).toBeNull();
  expect(document.querySelector('.om-sa-build-wait-banner')).toBeNull();
  expect(readBuildWait()).toBeNull();
});

it.each([false, true])('auto-opens the right preview viewer when a standalone image finishes generating and respects explicit close (archived Motion project: %s, OPEND-8538)', async archived => {
  const imageChatId = '85380000-0000-4000-8000-000000000001';
  const runningChat: SuperAgentChat = {
    ...sampleChat,
    id: imageChatId,
    intent: 'poster',
    projectKind: 'workspace',
    state: 'running',
    approvals: [],
    messages: [{ id: 'u-1', role: 'user', text: 'Generate a purple kitten image', createdAt: 1000 }],
    artifacts: [],
    activeArtifactId: undefined,
  };
  if (archived) {
    runningChat.artifacts.push({ id: 'motion:ref', kind: 'motion-project', projectId: 'ref', title: 'Reference', createdAt: 1001, updatedAt: 1001 });
    runningChat.messages.push({
      id: 't', role: 'tool', text: '', createdAt: 1200,
      toolEvent: { callId: 'call', tool: 'opendesign_project_write', label: 'Archive', status: 'completed',
        outputPreview: JSON.stringify({ studio: 'motion', projectId: 'ref', trashed: true }) },
    });
  }
  const fallback = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${imageChatId}`) return Response.json({ conversation: runningChat });
    if (String(input) === '/cloud-api/super-agent/chats/85380000/files?path=assets/purple-kitten.png') return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '1024' } });
    return fallback(input, init);
  });

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace
        active
        chatId={imageChatId}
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
  expect(container.querySelector('.om-sa-viewer')).toBeNull();

  // Standalone generated image arrives via live SSE (pilot-asset card without explicit presentation message).
  const generatedImage: SuperAgentArtifact = {
    id: `pilot-asset:${imageChatId}:assets/purple-kitten.png`,
    kind: 'asset-image',
    title: 'Purple Kitten',
    filePath: 'assets/purple-kitten.png',
    url: '/cloud-api/super-agent/chats/85380000/files?path=assets/purple-kitten.png',
    previewUrl: '/cloud-api/super-agent/chats/85380000/files?path=assets/purple-kitten.png',
    createdAt: 2000,
    updatedAt: 2000,
    presentedAt: 2000,
  };
  const completedChat: SuperAgentChat = {
    ...runningChat,
    state: 'idle',
    updatedAt: 2000,
    artifacts: [...runningChat.artifacts, generatedImage],
    activeArtifactId: generatedImage.id,
    messages: [
      ...runningChat.messages,
      { id: 'a-1', role: 'assistant', text: 'Purple kitten is ready in the preview panel on the right.', createdAt: 2001, artifactIds: [generatedImage.id] },
    ],
  };
  await act(async () => {
    for (const listener of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
      listener({ data: JSON.stringify(completedChat) } as MessageEvent);
    }
  });
  await flush();

  // Right preview viewer auto-opens displaying the generated image.
  expect(container.querySelector('.om-sa-viewer')).not.toBeNull();
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(generatedImage.url);

  // Closing the viewer explicitly prevents subsequent metadata echoes from reopening it.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();

  await act(async () => {
    for (const listener of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
      listener({
        data: JSON.stringify({
          ...completedChat,
          updatedAt: 3000,
          artifacts: [...runningChat.artifacts, { ...generatedImage, presentedAt: 3000, updatedAt: 3000 }],
        }),
      } as MessageEvent);
    }
  });
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
});

it('shows an unavailable-workspace hint and Back to home recovery button on 404/403 chat load failures without visibility 404 loops (OPEND-8539)', async () => {
  const missingChatId = '85390000-0000-4000-8000-000000000001';
  const fallback = globalThis.fetch;
  let chatGets = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${missingChatId}`) {
      chatGets += 1;
      return new Response(JSON.stringify({ error: 'Conversation not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return fallback(input, init);
  });

  const onChatIdChange = vi.fn();
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace
        active
        chatId={missingChatId}
        onChatIdChange={onChatIdChange}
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

  expect(chatGets).toBe(1);
  expect(container.textContent).toContain('Could not load conversation');
  expect(container.textContent).toContain('This conversation is unavailable or belongs to another workspace.');

  // Visibility resync must not spam extra 404 GETs once a terminal 404/403 is observed.
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await flush();
  expect(chatGets).toBe(1);

  // Clicking Back to home clears the stale route cleanly.
  const backHomeBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-empty-state button')]
    .find(btn => btn.textContent?.includes('Back to home'));
  expect(backHomeBtn).toBeTruthy();
  await act(async () => backHomeBtn!.click());
  await flush();
  expect(onChatIdChange).toHaveBeenCalledWith(null, true);
});

it('exits a stale cloud conversation without issuing 404 GETs when the workspace identity switches (OPEND-8451)', async () => {
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  setPrivateSwrIdentity({ userId: 'u-8451', workspaceId: 'ws-a' });
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
  });

  const oldChatId = '84510000-0000-4000-8000-000000000001';
  const fallback = globalThis.fetch;
  const chatGetWorkspaces: string[] = [];
  let activeWorkspace = 'ws-a';
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `${SUPER_AGENT_API}/chats/${oldChatId}`) {
      chatGetWorkspaces.push(activeWorkspace);
      return activeWorkspace === 'ws-a'
        ? Response.json({ conversation: { ...sampleChat, id: oldChatId } })
        : new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return fallback(input, init);
  });

  const onChatIdChange = vi.fn();
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace
        active
        chatId={oldChatId}
        onChatIdChange={onChatIdChange}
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
  expect(chatGetWorkspaces).toEqual(['ws-a']);

  // Switching to ws-b while oldChatId is still mounted exits to /agent without refetching oldChatId under ws-b.
  activeWorkspace = 'ws-b';
  await act(async () => {
    setPrivateSwrIdentity({ userId: 'u-8451', workspaceId: 'ws-b' });
  });
  await flush();

  expect(onChatIdChange).toHaveBeenCalledWith(null, true);
  expect(chatGetWorkspaces).toEqual(['ws-a']);
  expect(container.textContent).not.toContain('Could not load conversation');
});
