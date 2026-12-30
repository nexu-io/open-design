// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import {
  SUPER_AGENT_API,
  type SuperAgentChat,
  type SuperAgentExternalTaskSummary,
} from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { AppSidebar } from '../motion/AppSidebar';
import { WorkspaceChromeContext, type WorkspaceChromeContextValue } from '../motion/WorkspaceChromeContext';
import { AgentTasksProvider } from './AgentTasksContext';
import { conversationTaskTooltip, externalTaskTooltip } from './ConversationSidebar';
import { ExternalHandoffReadyPanel, ExternalMcpHandoffPanel } from './ExternalMcpHandoffPanel';
import { clearSuperAgentCache } from './superAgentClient';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise(resolve => setTimeout(resolve, 25));

function makeChromeValue(): WorkspaceChromeContextValue {
  return {
    assetsOpen: false,
    openAssets: vi.fn(),
    returnFromAssets: vi.fn(),
    closeAssets: vi.fn(),
    openBrandKit: vi.fn(),
    settings: { providers: [] } as unknown as WorkspaceChromeContextValue['settings'],
  };
}

const sampleExternalGame: GameCard = {
  id: '61a216c6-7cfe-4864-8e97-caf8f4ddf1e0',
  title: 'Desk Escape',
  description: 'Portrait stealth office mini-game built via external MCP.',
  genre: 'casual',
  style: null,
  setting: 'modern',
  multiplayer: false,
  maxPlayers: 1,
  orientation: 'portrait',
  status: 'ready',
  cover: null,
  playUrl: '/api/games/61a216c6-7cfe-4864-8e97-caf8f4ddf1e0/play/index.html',
  plays: 0,
  likes: 0,
  dislikes: 0,
  reaction: 0,
  favorite: false,
  source: 'mine',
  remixOf: null,
  controls: 'Hold to craft, release to work.',
  mcpOrigin: {
    hostAgent: 'antigravity',
    clientName: 'antigravity',
    channel: 'mcp_stdio',
    lastAction: 'validated',
    lastUpdatedAt: new Date().toISOString(),
  },
  createdAt: '2026-12-03T08:46:20.531Z',
  updatedAt: '2026-12-03T09:12:30.779Z',
};

const sampleExternalTask: SuperAgentExternalTaskSummary = {
  id: `ext-game:${sampleExternalGame.id}`,
  studio: 'game',
  projectId: sampleExternalGame.id,
  title: sampleExternalGame.title,
  status: 'ready',
  orientation: 'portrait',
  description: sampleExternalGame.description,
  origin: sampleExternalGame.mcpOrigin,
  createdAt: Date.parse(sampleExternalGame.createdAt),
  updatedAt: Date.parse(sampleExternalGame.updatedAt),
};

describe('External MCP mirror sidebar and explicit handoff', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearSuperAgentCache();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders external MCP games in AppSidebar Tasks with client brand mark, active highlight, and click navigation', async () => {
    const onOpenGame = vi.fn();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${SUPER_AGENT_API}/chats`) {
        return Response.json({
          conversations: [
            {
              id: 'chat-local-1',
              title: 'Local Knight Game',
              intent: 'game',
              engine: 'codex',
              state: 'idle',
              artifactCount: 1,
              messageCount: 2,
              createdAt: 1000,
              updatedAt: 2000,
            },
          ],
          externalTasks: [sampleExternalTask],
        });
      }
      return Response.json({});
    }) as typeof fetch;

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={makeChromeValue()}>
            <AgentTasksProvider activeChatId={null}>
              <AppSidebar
                currentPage={null}
                activeChatId={null}
                activeGameId={sampleExternalGame.id}
                destination={null}
                specialty={{ id: 'game', surface: 'techniques', title: 'Games', icon: 'gamepad-line' } as any}
                motionActive={false}
                settings={null}
                trackingPage="explore"
                onNewTask={vi.fn()}
                onSelectChat={vi.fn()}
                onOpenPage={vi.fn()}
                onNavigate={vi.fn()}
                onChooseStudio={vi.fn()}
                openSettings={vi.fn()}
                openAsset={vi.fn()}
                onCommunity={vi.fn()}
                onSkill={vi.fn()}
                onOpenGame={onOpenGame}
                onCollapse={vi.fn()}
              />
            </AgentTasksProvider>
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flush();
    await flush();

    const externalRow = container.querySelector<HTMLElement>('[data-external="true"]');
    expect(externalRow).toBeTruthy();
    expect(externalRow?.textContent).toContain('Desk Escape');
    expect(externalRow?.textContent).toContain('MCP');
    expect(externalRow?.getAttribute('data-active')).toBe('true');
    // Keep the game intent icon on the left and combine client brand mark + MCP into one trailing badge.
    expect(externalRow?.querySelector('.om-sa-chat-icon-wrap [data-intent="game"]')).toBeTruthy();
    expect(externalRow?.querySelector('.om-sa-external-mcp-pill [data-provider="antigravity"]')).toBeTruthy();

    const rowBtn = externalRow?.querySelector<HTMLButtonElement>('.om-sa-chat-row-btn');
    await act(async () => {
      rowBtn?.click();
    });
    expect(onOpenGame).toHaveBeenCalledWith(sampleExternalGame.id);

    const identityT = (key: string, params?: Record<string, string | number>) =>
      params ? key.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? '')) : key;
    expect(externalTaskTooltip(sampleExternalTask, identityT)).toEqual({
      label: 'Created by external Antigravity via MCP',
      description: 'External task · Click to preview or take over',
    });
    expect(conversationTaskTooltip({
      id: 'native-1',
      title: 'Native Game',
      engine: 'codex',
      state: 'idle',
      artifactCount: 1,
      messageCount: 2,
      createdAt: 1,
      updatedAt: 2,
    }, identityT)).toEqual({
      label: 'Created by OpenDesign Super Agent',
    });
    expect(conversationTaskTooltip({
      id: 'handed-off-1',
      title: 'Desk Escape',
      engine: 'codex',
      state: 'idle',
      artifactCount: 1,
      messageCount: 0,
      externalHandoff: { origin: sampleExternalGame.mcpOrigin },
      createdAt: 1,
      updatedAt: 2,
    }, identityT)).toEqual({
      label: 'Continued in OpenDesign Super Agent',
      description: 'Originally created by external Antigravity via MCP',
    });
  });

  it('shows read-only ExternalMcpHandoffPanel without auto-creating a chat, and hands off cleanly on click', async () => {
    const onChatIdChange = vi.fn();
    let createdPayloads: any[] = [];
    const createdChat: SuperAgentChat = {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Desk Escape',
      intent: 'game',
      engine: 'codex',
      permissionMode: 'auto',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: 'idle',
      messages: [],
      artifacts: [
        {
          id: `game:${sampleExternalGame.id}`,
          kind: 'game-project',
          projectId: sampleExternalGame.id,
          title: 'Desk Escape',
          url: sampleExternalGame.playUrl,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      activeArtifactId: `game:${sampleExternalGame.id}`,
      approvals: [],
      externalHandoff: {
        studio: 'game',
        projectId: sampleExternalGame.id,
        title: 'Desk Escape',
        origin: sampleExternalGame.mcpOrigin,
        handedOffAt: Date.now(),
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/cloud-api/games') {
        return Response.json({ games: [sampleExternalGame] });
      }
      if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
        return Response.json({ conversations: [], externalTasks: [sampleExternalTask] });
      }
      if (url === `${SUPER_AGENT_API}/chats?gameId=${sampleExternalGame.id}`) {
        return Response.json({ conversations: [] });
      }
      if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
        createdPayloads.push(JSON.parse(String(init.body)));
        return Response.json({ conversation: createdChat });
      }
      if (url === `${SUPER_AGENT_API}/chats/${createdChat.id}`) {
        return Response.json({ conversation: createdChat });
      }
      if (url.includes('/settings/agents')) {
        return Response.json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }], default: { agent: 'codex' } });
      }
      if (url.includes('/agent-runtimes')) {
        return Response.json({ localDirectAvailable: true, runtimes: [] });
      }
      if (url.includes('/resources')) {
        return Response.json({ counts: {}, items: [], generatedAt: Date.now() });
      }
      return Response.json({});
    }) as typeof fetch;

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
            requestedGameId={sampleExternalGame.id}
            isGameStudioRoute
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
    // Wait for the lazy panel to mount before checking the handoff state.
    await vi.waitFor(async () => {
      await act(flush);
      expect(container.querySelector('.om-sa-external-handoff')).toBeTruthy();
    }, { timeout: 3000 });

    // No empty chat auto-created; read-only handoff panel shown and composer detached.
    expect(createdPayloads).toHaveLength(0);
    const panel = container.querySelector('.om-sa-external-handoff');
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain('Created via Antigravity MCP');
    expect(panel?.textContent).toContain('Desk Escape');
    expect(panel?.textContent).toContain('Validated build');
    expect(container.querySelector('.om-sa-composer-placement')).toBeNull();

    const takeOverBtn = container.querySelector<HTMLButtonElement>('.om-sa-external-handoff-primary');
    expect(takeOverBtn).toBeTruthy();
    await act(async () => {
      takeOverBtn?.click();
    });
    await flush();

    expect(createdPayloads).toHaveLength(1);
    expect(createdPayloads[0].externalHandoff?.projectId).toBe(sampleExternalGame.id);
    expect(createdPayloads[0].initialArtifact?.projectId).toBe(sampleExternalGame.id);
    expect(onChatIdChange).toHaveBeenCalledWith(createdChat.id);
  });

  it('renders ExternalHandoffReadyPanel suggestion chips and ExternalMcpHandoffPanel preview fallback', async () => {
    const onPickPrompt = vi.fn();
    const onOpenPreview = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <div>
            <ExternalMcpHandoffPanel
              game={sampleExternalGame}
              viewerOpen={false}
              takingOver={false}
              onTakeOver={vi.fn()}
              onOpenPreview={onOpenPreview}
            />
            <ExternalHandoffReadyPanel
              handoff={{
                studio: 'game',
                projectId: sampleExternalGame.id,
                title: '摸鱼大逃亡',
                origin: sampleExternalGame.mcpOrigin,
                handedOffAt: Date.now(),
              }}
              onPickPrompt={onPickPrompt}
            />
          </div>
        </I18nProvider>,
      );
    });
    await flush();

    const previewBtn = container.querySelector<HTMLButtonElement>('.om-sa-external-handoff-secondary');
    expect(previewBtn).toBeTruthy();
    await act(async () => { previewBtn?.click(); });
    expect(onOpenPreview).toHaveBeenCalledTimes(1);

    const chip = container.querySelector<HTMLButtonElement>('.om-sa-handoff-chip');
    expect(chip).toBeTruthy();
    await act(async () => { chip?.click(); });
    expect(onPickPrompt).toHaveBeenCalledTimes(1);
  });
});
