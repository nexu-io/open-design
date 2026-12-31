// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import {
  connectDesktopLocalAgentHandshake,
  resetDesktopLocalAgentForTest,
  type LocalAgentBootstrapSnapshot,
} from '../local-agent/desktopLocalAgentClient';
import { DESKTOP_LOCAL_RUNTIME_ID } from '../local-agent/desktopLocalAgentRuntime';
import { buildLocalMcpApprovalId } from '../local-agent/localAgentProjection';
import {
  registerRunningLocalSwitchGuard,
  resetLocalAgentSessionStoreForTest,
  tryGuardSwitchFromRunningLocalChat,
} from '../local-agent/localAgentSessionStore';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { AgentTasksProvider, useOptionalAgentTasks } from './AgentTasksContext';
import { ApprovalCard } from './ApprovalCard';
import {
  clearSuperAgentCache,
  compactSuperAgentChat,
  createSuperAgentChat,
  enqueueSuperAgentMessage,
  submitSuperAgentFeedback,
  superAgentBrowserEndpoint,
  superAgentSessionExportUrl,
  switchSuperAgentChatModel,
  uploadSuperAgentFile,
} from './superAgentClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function createLocalSnapshot(): LocalAgentBootstrapSnapshot {
  return {
    mode: 'local',
    accountId: 'acc-1',
    providers: [
      {
        id: 'claude',
        label: 'Claude Code',
        kind: 'byoa-cli',
        installed: true,
        version: '2.1.0',
        authStatus: 'ready',
        models: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
      },
    ],
    textProviders: [],
    mediaProviders: [],
    mediaRoutingMode: 'byok-first',
    defaultMediaProviders: { image: null, video: null, audio: null },
    cloudMcp: {
      connected: false,
      endpoint: 'https://apps.open-design.ai/mcp',
      accountId: null,
      workspaceId: null,
      expiresAtMs: null,
      scope: null,
      toolCount: null,
      lastError: null,
    },
    sessions: [
      {
        sessionId: 'las_sess_1',
        accountKey: 'acc-1',
        title: 'Hero landing banner',
        providerId: 'claude',
        model: 'claude-sonnet-4-5',
        state: 'idle',
        messageCount: 2,
        lastTurnId: 'msg_2',
        createdAtMs: 1700000000000,
        updatedAtMs: 1700000000000,
      },
    ],
    activeTurn: null,
    legacyScan: {
      foundLegacyDir: false,
      legacyDirLabel: null,
      mediaEntries: [],
      textHints: [],
      preferredLegacyAgentId: null,
      localStorageNote: '',
      dismissed: true,
    },
  };
}

function mount(node: React.ReactNode, locale: 'en' | 'zh-CN' = 'en'): HTMLDivElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  document.body.innerHTML = '';
  resetLocalAgentSessionStoreForTest();
  resetDesktopLocalAgentForTest();
  clearSuperAgentCache();
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Super Agent native bridge for Local Agent', () => {
  it('hard-rejects all cloud-only endpoints for las_* IDs even when daemon is disconnected (zero cloud leaks)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await expect(switchSuperAgentChatModel('las_123', 'openai/gpt-5')).rejects.toThrow(/not supported for local/i);
    await expect(
      enqueueSuperAgentMessage('las_123', { requestId: 'r1', text: 'hi' }),
    ).rejects.toThrow(/not supported for local/i);
    await expect(
      submitSuperAgentFeedback({ chatId: 'las_123', rating: 'negative', note: 'oops', includeLogs: true }),
    ).rejects.toThrow(/not supported for local/i);
    await expect(
      uploadSuperAgentFile(new File(['abc'], 'a.txt', { type: 'text/plain' }), undefined, { chatId: 'las_123' }),
    ).rejects.toThrow(/not supported for local/i);
    await expect(compactSuperAgentChat('las_123')).rejects.toThrow(/not supported for local/i);
    expect(() => superAgentBrowserEndpoint('las_123', 'tab1')).toThrow(/not supported for local/i);
    expect(() => superAgentSessionExportUrl('las_123')).toThrow(/not supported for local/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('surfaces local desktop sessions inside AgentTasksProvider in cloud guest mode with zero cloud requests', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');

    const snapshot = createLocalSnapshot();
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith('/v1/handshake')) {
          return Response.json({ ok: true, sessionToken: 'tok-guest' });
        }
        if (url.endsWith('/v1/events')) {
          return new Response(new ReadableStream({ start() {} }), {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        if (url.endsWith('/v1/rpc')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { capability: string };
          if (parsed.capability === 'localAgent.bootstrap') {
            return Response.json({ ok: true, data: snapshot });
          }
          if (parsed.capability === 'localAgent.sessions.list') {
            return Response.json({ ok: true, data: snapshot.sessions });
          }
          if (parsed.capability === 'localAgent.sessions.create') {
            return Response.json({
              ok: true,
              data: {
                sessionId: 'las_guest_2',
                accountKey: 'acc-1',
                title: 'Guest Local Task',
                providerId: 'claude',
                model: 'claude-sonnet-4-5',
                state: 'idle',
                messageCount: 0,
                createdAtMs: 1700000005000,
                updatedAtMs: 1700000005000,
              },
            });
          }
        }
        return new Response('unexpected', { status: 401 });
      }),
    );

    await connectDesktopLocalAgentHandshake({ port: 45444, nonce: 'guest-nonce' });

    function TasksProbe() {
      const tasks = useOptionalAgentTasks();
      return (
        <div data-testid="tasks-probe">
          {(tasks?.conversations ?? []).map(c => (
            <span key={c.id} data-id={c.id}>
              {c.title}
            </span>
          ))}
        </div>
      );
    }

    const host = mount(
      <AgentTasksProvider activeChatId={null}>
        <TasksProbe />
      </AgentTasksProvider>,
    );

    await vi.waitFor(() => {
      expect(host.textContent).toContain('Hero landing banner');
    });

    const created = await createSuperAgentChat({
      runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
      engine: 'claude',
      model: 'claude-sonnet-4-5',
      title: 'Guest Local Task',
    });
    expect(created.conversation.id).toBe('las_guest_2');

    await vi.waitFor(() => {
      expect(host.textContent).toContain('Guest Local Task');
    });

    // Confirm EVERY network request stayed on loopback desktop daemon (0 cloud calls / 0 401s).
    expect(requestedUrls.length).toBeGreaterThan(0);
    expect(requestedUrls.every(u => u.startsWith('http://127.0.0.1:45444/'))).toBe(true);
  });

  it('renders native ApprovalCard with localized Chinese labels for local MCP authorization', () => {
    const onApprove = vi.fn();
    const approvalId = buildLocalMcpApprovalId('las_sess_1', 'req_42');
    const host = mount(
      <ApprovalCard
        approval={{
          id: approvalId,
          kind: 'tool',
          singleUse: true,
          title: 'Authorize OpenDesign Cloud MCP?',
          target: 'OpenDesign Cloud MCP',
          summary:
            'Authorize once so your local agent can use all OpenDesign Studio MCP tools and official workflows (Design, Game, Motion, TV) and automatically continue this task in the same conversation.',
          detail: 'Endpoint: https://apps.open-design.ai/mcp',
        }}
        sending={false}
        onApprove={onApprove}
      />,
      'zh-CN',
    );

    expect(host.textContent).toContain('授权连接 OpenDesign 云端 MCP？');
    expect(host.textContent).toContain('授权并继续');
    expect(host.textContent).toContain('暂不授权，仅本地继续');

    const approveBtn = Array.from(host.querySelectorAll('button')).find(btn =>
      btn.textContent?.includes('授权并继续'),
    );
    const declineBtn = Array.from(host.querySelectorAll('button')).find(btn =>
      btn.textContent?.includes('暂不授权，仅本地继续'),
    );
    expect(approveBtn).toBeTruthy();
    expect(declineBtn).toBeTruthy();

    act(() => {
      approveBtn!.click();
      declineBtn!.click();
    });
    expect(onApprove).toHaveBeenNthCalledWith(1, approvalId, true);
    expect(onApprove).toHaveBeenNthCalledWith(2, approvalId, false);
  });

  it('routes cloud companion creations with initialArtifact to cloud /chats without sending desktop:local runtimeId', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/chats') && init?.method === 'POST') {
          capturedBodies.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
          return Response.json({
            conversation: {
              id: 'chat_cloud_companion_1',
              title: 'Design Companion',
              createdAt: 1700000000000,
              updatedAt: 1700000000000,
              state: 'idle',
              engine: 'codex',
              messages: [],
              artifacts: [],
              approvals: [],
              queuedMessages: [],
            },
          });
        }
        return new Response('unexpected', { status: 500 });
      }),
    );

    const res = await createSuperAgentChat({
      runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
      engine: 'codex',
      model: 'gpt-5.3-codex',
      title: 'Design Companion',
      intent: 'design',
      initialArtifact: {
        id: 'design:proj_1',
        kind: 'design-project',
        projectId: 'proj_1',
        title: 'Design Companion',
      },
    });
    expect(res.conversation.id).toBe('chat_cloud_companion_1');
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0]?.runtimeId).toBeUndefined();
    expect(capturedBodies[0]?.initialArtifact).toBeTruthy();
  });

  it('intercepts switching away from a running local chat via the registered confirmation guard and releases on unmount', () => {
    let pendingConfirm: (() => void) | null = null;
    const unregister = registerRunningLocalSwitchGuard(onConfirm => {
      pendingConfirm = onConfirm;
      return true;
    });
    const proceeded = vi.fn();

    expect(tryGuardSwitchFromRunningLocalChat(proceeded)).toBe(true);
    expect(proceeded).not.toHaveBeenCalled();
    expect(pendingConfirm).toBeTypeOf('function');

    pendingConfirm!();
    expect(proceeded).toHaveBeenCalledTimes(1);

    unregister();
    expect(tryGuardSwitchFromRunningLocalChat(proceeded)).toBe(false);
  });
});
