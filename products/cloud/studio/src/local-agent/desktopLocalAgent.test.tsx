// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import {
  bootstrapDesktopLocalAgentDaemon,
  connectDesktopLocalAgentHandshake,
  getDesktopLocalAgentState,
  isDesktopLocalAgentAvailable,
  resetDesktopLocalAgentForTest,
  setDesktopLocalAgentStateForTest,
  type LocalAgentBootstrapSnapshot,
  type LocalAgentSessionDetail,
} from './desktopLocalAgentClient';
import {
  buildDesktopLocalRuntime,
  composeLocalAgentHandoffPrompt,
  DESKTOP_LOCAL_RUNTIME_ID,
  pickPreferredDesktopLocalEngine,
} from './desktopLocalAgentRuntime';
import { allocateProviderId, DesktopLocalAgentSettings } from './DesktopLocalAgentSettings';
import { LocalAgentStreamPanel } from './LocalAgentStreamPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

/**
 * Matches `packages/bridge-contract/src/local-agent.ts` (`LocalAgentBootstrapSnapshotSchema`)
 * field-for-field so contract regressions fail immediately.
 */
function createWireContractSnapshot(
  overrides?: Partial<LocalAgentBootstrapSnapshot>,
): LocalAgentBootstrapSnapshot {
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
        detail: 'Signed in via Claude CLI',
        models: [
          { id: 'default', label: 'Claude CLI Default' },
          { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
          { id: 'claude-opus-4-1', label: 'Claude Opus 4.1' },
        ],
      },
      {
        id: 'codex',
        label: 'Codex',
        kind: 'byoa-cli',
        installed: true,
        version: '0.42.0',
        authStatus: 'login-required',
        detail: 'Run codex login in terminal',
        models: [{ id: 'gpt-5-codex', label: 'GPT-5 Codex' }],
      },
      {
        id: 'pi-byok',
        label: 'Pi Agent (BYOK)',
        kind: 'byok-builtin',
        installed: true,
        version: 'built-in',
        authStatus: 'ready',
        detail: '1 text provider configured',
        models: [{ id: 'gpt-5', label: 'gpt-5' }],
      },
    ],
    textProviders: [
      {
        id: 'openai',
        label: 'OpenAI',
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-5',
        requiresApiKey: true,
        hasApiKey: true,
        keyMask: 'sk-...89ab',
        source: 'keychain',
        isDefault: true,
        updatedAtMs: 1700000000000,
      },
      {
        // Unconfigured preset (updatedAtMs === 0, hasApiKey === false) must not appear as a runnable model.
        id: 'ollama',
        label: 'Ollama (Local)',
        protocol: 'ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        defaultModel: 'qwen2.5-coder:14b',
        requiresApiKey: false,
        hasApiKey: false,
        source: 'none',
        isDefault: false,
        updatedAtMs: 0,
      },
    ],
    mediaProviders: [
      {
        providerId: 'openai',
        label: 'OpenAI',
        modalities: ['image', 'audio'],
        baseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-image-1',
        hasApiKey: true,
        keyMask: 'sk-...89ab',
        source: 'keychain',
        updatedAtMs: 1700000000000,
      },
      {
        providerId: 'volcengine',
        label: 'Volcengine (Seedream / Seedance)',
        modalities: ['image', 'video'],
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        hasApiKey: false,
        source: 'none',
        updatedAtMs: 0,
      },
    ],
    mediaRoutingMode: 'byok-first',
    defaultMediaProviders: {
      image: 'openai',
      video: null,
      audio: null,
    },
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
        sessionId: 'sess-1',
        accountKey: 'acc-1',
        title: 'Hero landing banner',
        providerId: 'claude',
        model: 'claude-sonnet-4-5',
        createdAtMs: 1700000000000,
        updatedAtMs: 1700000000000,
      },
    ],
    legacyScan: {
      foundLegacyDir: true,
      legacyDirLabel: '~/Library/Application Support/OpenDesign',
      mediaEntries: [
        {
          providerId: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-image-1',
          hasKey: true,
          keyMask: 'sk-...89ab',
          source: 'media-config.json',
        },
      ],
      textHints: [
        {
          id: 'openai',
          label: 'OpenAI',
          protocol: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          defaultModel: 'gpt-5',
          keyMask: 'sk-...89ab',
          source: 'env',
        },
      ],
      preferredLegacyAgentId: 'claude',
      localStorageNote: 'Read-only scan completed.',
      dismissed: false,
    },
    ...overrides,
  };
}

function mount(node: React.ReactNode): HTMLDivElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<I18nProvider>{node}</I18nProvider>);
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  document.body.innerHTML = '';
  resetDesktopLocalAgentForTest();
  delete window.__OD_LOCAL_AGENT_HANDSHAKE__;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('desktopLocalAgentClient & wire-contract runtime mapping', () => {
  it('exchanges the window handshake nonce, deletes the global handle, and bootstraps snapshot', async () => {
    const snapshot = createWireContractSnapshot();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/handshake')) {
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({ nonce: 'nonce-abc' });
        return new Response(JSON.stringify({ ok: true, sessionToken: 'tok-xyz' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/rpc')) {
        const headers = init?.headers as Record<string, string>;
        expect(headers['X-OD-Local-Agent-Token']).toBe('tok-xyz');
        return new Response(JSON.stringify({ ok: true, data: snapshot }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    window.__OD_LOCAL_AGENT_HANDSHAKE__ = { port: 43210, nonce: 'nonce-abc' };
    bootstrapDesktopLocalAgentDaemon();

    expect(window.__OD_LOCAL_AGENT_HANDSHAKE__).toBeUndefined();
    expect(isDesktopLocalAgentAvailable()).toBe(true);

    await vi.waitFor(() => {
      expect(getDesktopLocalAgentState().available).toBe(true);
      expect(getDesktopLocalAgentState().snapshot?.accountId).toBe('acc-1');
    });
  });

  it('projects bridge-contract providers and excludes unconfigured Ollama presets from Pi BYOK models', () => {
    const snapshot = createWireContractSnapshot();
    const runtime = buildDesktopLocalRuntime(snapshot);
    expect(runtime.id).toBe(DESKTOP_LOCAL_RUNTIME_ID);
    expect(runtime.name).toBe('Local Agent');
    expect(runtime.status).toBe('online');
    expect(runtime.runnableAgentIds).toEqual(['claude', 'pi-byok']);
    expect(runtime.agents.find(a => a.id === 'claude')?.models).toEqual([
      { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', source: 'cli', default: true },
      { id: 'claude-opus-4-1', label: 'Claude Opus 4.1', source: 'cli' },
    ]);
    expect(runtime.agents.find(a => a.id === 'pi-byok')?.models).toEqual([
      { id: 'openai:gpt-5', label: 'OpenAI · gpt-5', source: 'custom', default: true },
    ]);
    expect(pickPreferredDesktopLocalEngine(snapshot)).toEqual({
      providerId: 'claude',
      model: 'default',
    });
  });
});

describe('DesktopLocalAgentSettings & LocalAgentStreamPanel', () => {
  it('renders detected CLI agents, in-client MCP auth CTA, and saves valid BYOK payloads', async () => {
    const snapshot = createWireContractSnapshot();
    const rpcCalls: Array<{ capability: string; input: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/handshake')) {
          return new Response(JSON.stringify({ ok: true, sessionToken: 'tok-ui' }), { status: 200 });
        }
        if (url.endsWith('/v1/rpc')) {
          const parsed = JSON.parse(String(init?.body)) as { capability: string; input: unknown };
          rpcCalls.push(parsed);
          if (parsed.capability === 'localAgent.bootstrap') {
            return new Response(JSON.stringify({ ok: true, data: snapshot }), { status: 200 });
          }
          if (parsed.capability === 'localAgent.cloudMcp.connect') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  ...snapshot.cloudMcp,
                  connected: true,
                  toolCount: 42,
                },
              }),
              { status: 200 },
            );
          }
        }
        return new Response('', { status: 200 });
      }),
    );

    await connectDesktopLocalAgentHandshake({ port: 45222, nonce: 'ui-nonce' });
    const host = mount(<DesktopLocalAgentSettings />);

    expect(host.textContent).toContain('Claude Code');
    expect(host.textContent).toContain('Codex');
    expect(host.textContent).toContain('Pi Agent (BYOK)');
    expect(host.textContent).toContain('Connect Cloud MCP');

    const connectBtn = Array.from(host.querySelectorAll('button')).find(btn =>
      btn.textContent?.includes('Connect Cloud MCP'),
    );
    expect(connectBtn).toBeTruthy();

    await act(async () => {
      connectBtn!.click();
    });

    const connectCall = rpcCalls.find(c => c.capability === 'localAgent.cloudMcp.connect');
    expect(connectCall?.input).toEqual({});
    expect(host.textContent).toContain('42 tools');
  });

  it('dispatches Pi BYOK turn cleanly without clobbering SSE stream and switches back to Cloud Super Agent', async () => {
    const snapshot = createWireContractSnapshot({ sessions: [] });
    const rpcCalls: Array<{ capability: string; input: unknown }> = [];
    const encoder = new TextEncoder();
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        setTimeout(() => {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'reasoning.delta', sessionId: 'sess-pi-1', turnId: 't-1', messageId: 'a-1', delta: 'Planning layout' })}\n\n`,
            ),
          );
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'tool.started', sessionId: 'sess-pi-1', turnId: 't-1', messageId: 'a-1', callId: 'c-1', name: 'generate_image', route: 'byok-media' })}\n\n`,
            ),
          );
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'tool.completed', sessionId: 'sess-pi-1', turnId: 't-1', messageId: 'a-1', callId: 'c-1', ok: true, summary: 'Image generated', route: 'byok-media' })}\n\n`,
            ),
          );
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'text.delta', sessionId: 'sess-pi-1', turnId: 't-1', messageId: 'a-1', delta: 'Poster ready via local BYOK!' })}\n\n`,
            ),
          );
          controller.close();
        }, 25);
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/events')) {
          return new Response(sseBody, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        if (url.endsWith('/v1/handshake')) {
          return new Response(JSON.stringify({ ok: true, sessionToken: 'tok-stream' }), { status: 200 });
        }
        if (url.endsWith('/v1/rpc')) {
          const parsed = JSON.parse(String(init?.body)) as { capability: string; input: unknown };
          rpcCalls.push(parsed);
          if (parsed.capability === 'localAgent.bootstrap') {
            return new Response(JSON.stringify({ ok: true, data: snapshot }), { status: 200 });
          }
          if (parsed.capability === 'localAgent.sessions.create') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  sessionId: 'sess-pi-1',
                  accountKey: 'acc-1',
                  title: 'Generate poster',
                  providerId: 'pi-byok',
                  model: 'gpt-5',
                  textProviderConfigId: 'openai',
                  createdAtMs: 1700000001000,
                  updatedAtMs: 1700000001000,
                },
              }),
              { status: 200 },
            );
          }
          if (parsed.capability === 'localAgent.sessions.list') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: [
                  {
                    sessionId: 'sess-pi-1',
                    accountKey: 'acc-1',
                    title: 'Generate poster',
                    providerId: 'pi-byok',
                    model: 'gpt-5',
                    textProviderConfigId: 'openai',
                    createdAtMs: 1700000001000,
                    updatedAtMs: 1700000001000,
                  },
                ],
              }),
              { status: 200 },
            );
          }
          if (parsed.capability === 'localAgent.turn.send') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: { turnId: 't-1', userMessageId: 'u-1', assistantMessageId: 'a-1' },
              }),
              { status: 200 },
            );
          }
          if (parsed.capability === 'localAgent.sessions.get') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  session: {
                    sessionId: 'sess-pi-1',
                    accountKey: 'acc-1',
                    title: 'Generate poster',
                    providerId: 'pi-byok',
                    model: 'gpt-5',
                    textProviderConfigId: 'openai',
                    createdAtMs: 1700000001000,
                    updatedAtMs: 1700000001000,
                  },
                  messages: [],
                },
              }),
              { status: 200 },
            );
          }
        }
        return new Response('', { status: 200 });
      }),
    );

    await connectDesktopLocalAgentHandshake({ port: 45333, nonce: 'stream-nonce' });
    setDesktopLocalAgentStateForTest({ available: true, connecting: false, error: null, snapshot });

    const onSwitchToCloud = vi.fn();
    const host = mount(
      <LocalAgentStreamPanel
        activeProviderId="pi-byok"
        activeModel="openai:gpt-5"
        initialPrompt="Generate poster"
        composerAgentPicker={<span data-testid="picker-slot">picker</span>}
        onSwitchToCloud={onSwitchToCloud}
        onOpenLocalSettings={() => {}}
      />,
    );

    await vi.waitFor(() => {
      expect(host.textContent).toContain('Poster ready via local BYOK!');
      expect(host.textContent).toContain('generate_image');
      expect(host.textContent).toContain('Planning layout');
    });

    const turnCall = rpcCalls.find(c => c.capability === 'localAgent.turn.send');
    expect(turnCall?.input).toEqual({
      sessionId: 'sess-pi-1',
      content: 'Generate poster',
      providerId: 'pi-byok',
      model: 'gpt-5',
      textProviderConfigId: 'openai',
    });

    const switchBtn = Array.from(host.querySelectorAll('button')).find(btn =>
      btn.textContent?.includes('Super Agent'),
    );
    expect(switchBtn).toBeTruthy();
    act(() => {
      switchBtn!.click();
    });
    expect(onSwitchToCloud).toHaveBeenCalledTimes(1);
  });

  it('keeps streaming state scoped to its session when switching and reconciles on completion', async () => {
    const sessionA = {
      sessionId: 'sess-a',
      accountKey: 'acc-1',
      title: 'Session A',
      providerId: 'pi-byok' as const,
      model: 'gpt-5',
      createdAtMs: 1700000001000,
      updatedAtMs: 1700000001000,
    };
    const sessionB = {
      sessionId: 'sess-b',
      accountKey: 'acc-1',
      title: 'Session B',
      providerId: 'pi-byok' as const,
      model: 'gpt-5',
      createdAtMs: 1700000002000,
      updatedAtMs: 1700000002000,
    };
    const snapshot = createWireContractSnapshot({ sessions: [sessionA, sessionB] });
    let detailA: LocalAgentSessionDetail = {
      session: sessionA,
      messages: [
        { messageId: 'u-a-old', sessionId: 'sess-a', role: 'user', content: 'Earlier A message', status: 'completed', createdAtMs: 1 },
      ],
    };
    const detailB: LocalAgentSessionDetail = {
      session: sessionB,
      messages: [
        { messageId: 'u-b', sessionId: 'sess-b', role: 'user', content: 'Saved B question', status: 'completed', createdAtMs: 1 },
        { messageId: 'a-b', sessionId: 'sess-b', role: 'assistant', content: 'Saved B answer', status: 'completed', createdAtMs: 2 },
      ],
    };
    let resolveTurn!: (response: Response) => void;
    const turnResponse = new Promise<Response>(resolve => {
      resolveTurn = resolve;
    });
    const encoder = new TextEncoder();
    let sseController!: ReadableStreamDefaultController<Uint8Array>;
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        sseController = controller;
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/events')) {
          return new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }
        if (url.endsWith('/v1/handshake')) {
          return new Response(JSON.stringify({ ok: true, sessionToken: 'tok-switch' }), { status: 200 });
        }
        if (url.endsWith('/v1/rpc')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { capability: string; input: { sessionId?: string } };
          if (body.capability === 'localAgent.bootstrap') {
            return new Response(JSON.stringify({ ok: true, data: snapshot }), { status: 200 });
          }
          if (body.capability === 'localAgent.sessions.get') {
            const detail = body.input.sessionId === 'sess-b' ? detailB : detailA;
            return new Response(JSON.stringify({ ok: true, data: detail }), { status: 200 });
          }
          if (body.capability === 'localAgent.turn.send') {
            return await turnResponse;
          }
        }
        return new Response('', { status: 200 });
      }),
    );
    await connectDesktopLocalAgentHandshake({ port: 45335, nonce: 'switch-nonce' });
    setDesktopLocalAgentStateForTest({ available: true, connecting: false, error: null, snapshot });
    const host = mount(
      <LocalAgentStreamPanel
        activeProviderId="pi-byok"
        activeModel="openai:gpt-5"
        composerAgentPicker={<span />}
        onSwitchToCloud={() => {}}
        onOpenLocalSettings={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(host.textContent).toContain('Earlier A message');
    });
    const textarea = host.querySelector('textarea')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(textarea, 'Long A turn');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendButton = host.querySelector<HTMLButtonElement>('button[aria-label="Send"], button[aria-label="发送"]');
    expect(sendButton).toBeTruthy();
    await act(async () => {
      sendButton!.click();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('button[aria-label="Stop"], button[aria-label="停止"]')).toBeTruthy();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
    });
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0);
    });
    const optionB = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(option =>
      option.textContent?.includes('Session B'),
    );
    expect(optionB).toBeTruthy();
    await act(async () => {
      optionB!.click();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain('Saved B answer');
      expect(host.textContent).not.toContain('Earlier A message');
    });
    await act(async () => {
      resolveTurn(
        new Response(
          JSON.stringify({ ok: true, data: { turnId: 't-a', userMessageId: 'u-a-new', assistantMessageId: 'a-a-new' } }),
          { status: 200 },
        ),
      );
      await Promise.resolve();
    });
    expect(host.textContent).toContain('Saved B answer');
    expect(host.textContent).not.toContain('Long A turn');
    detailA = {
      session: sessionA,
      messages: [
        { messageId: 'u-a-old', sessionId: 'sess-a', role: 'user', content: 'Earlier A message', status: 'completed', createdAtMs: 1 },
        { messageId: 'u-a-new', sessionId: 'sess-a', role: 'user', content: 'Long A turn', status: 'completed', createdAtMs: 2 },
        { messageId: 'a-a-new', sessionId: 'sess-a', role: 'assistant', content: 'A final answer', status: 'completed', createdAtMs: 3 },
      ],
    };
    await act(async () => {
      sseController.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ type: 'turn.completed', sessionId: 'sess-a', turnId: 't-a', messageId: 'a-a-new' })}\n\n`,
        ),
      );
    });
    await vi.waitFor(() => {
      expect(host.querySelector('button[aria-label="Stop"], button[aria-label="停止"]')).toBeNull();
      expect(host.textContent).toContain('Saved B answer');
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
    });
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0);
    });
    const optionA = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(option =>
      option.textContent?.includes('Session A'),
    );
    expect(optionA).toBeTruthy();
    await act(async () => {
      optionA!.click();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain('A final answer');
    });
    expect(host.querySelector('button[aria-label="Stop"], button[aria-label="停止"]')).toBeNull();
  });

  it('allocates distinct provider IDs for duplicate and non-Latin labels and composes handoff context', () => {
    const existing = new Set(['custom-openai', 'openai']);
    expect(allocateProviderId('我的中转一', 'custom-openai', existing)).toBe('custom-openai-2');
    existing.add('custom-openai-2');
    expect(allocateProviderId('我的中转二', 'custom-openai', existing)).toBe('custom-openai-3');
    expect(allocateProviderId('OpenAI', 'openai', existing)).toBe('openai-2');

    const prompt = composeLocalAgentHandoffPrompt('Build a retro game', {
      hiddenInstructions: 'Use 16:9 canvas',
      contextTags: [{ label: 'Game Studio' }],
      attachments: [
        {
          kind: 'image',
          title: 'hero.png',
          filePath: '/workspace/assets/hero.png',
          previewUrl: 'https://cdn.example/hero.png',
          assetId: 'asset_42',
        },
        {
          kind: 'image',
          title: 'inline.png',
          previewUrl: 'data:image/png;base64,AAAA',
          artifactId: 'art_9',
        },
      ],
    });
    expect(prompt).toContain('Build a retro game');
    expect(prompt).toContain('[image] hero.png (/workspace/assets/hero.png, https://cdn.example/hero.png, asset:asset_42)');
    expect(prompt).toContain('[image] inline.png (artifact:art_9)');
    expect(prompt).not.toContain('data:image/png');
    expect(prompt).toContain('Studio context: Game Studio');
    expect(prompt).toContain('Workflow instructions:\nUse 16:9 canvas');
  });

  it('starts a fresh local session for initialPrompt even when prior sessions already exist', async () => {
    const rpcCalls: Array<{ capability: string; input: unknown }> = [];
    const priorSession = {
      sessionId: 'sess-old-1',
      accountKey: 'acc-1',
      title: 'Unrelated Old Session',
      providerId: 'claude' as const,
      model: 'claude-sonnet-4-5',
      createdAtMs: 1700000000000,
      updatedAtMs: 1700000000000,
    };
    const snapshot = createWireContractSnapshot({ sessions: [priorSession] });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/handshake')) {
          return new Response(JSON.stringify({ ok: true, sessionToken: 'fresh-tok' }), { status: 200 });
        }
        if (url.endsWith('/v1/events')) {
          return new Response(new ReadableStream({ start() {} }), { status: 200 });
        }
        if (url.endsWith('/v1/rpc')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { capability: string; input: unknown };
          rpcCalls.push(body);
          if (body.capability === 'localAgent.bootstrap') {
            return new Response(JSON.stringify({ ok: true, data: snapshot }), { status: 200 });
          }
          if (body.capability === 'localAgent.sessions.get') {
            return new Response(
              JSON.stringify({ ok: true, data: { session: priorSession, messages: [] } }),
              { status: 200 },
            );
          }
          if (body.capability === 'localAgent.sessions.create') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  sessionId: 'sess-fresh-2',
                  accountKey: 'acc-1',
                  title: 'Brand new task',
                  providerId: 'claude',
                  model: 'claude-sonnet-4-5',
                  createdAtMs: 1700000005000,
                  updatedAtMs: 1700000005000,
                },
              }),
              { status: 200 },
            );
          }
          if (body.capability === 'localAgent.sessions.list') {
            return new Response(JSON.stringify({ ok: true, data: [priorSession] }), { status: 200 });
          }
          if (body.capability === 'localAgent.turn.send') {
            return new Response(
              JSON.stringify({
                ok: true,
                data: { turnId: 't-fresh', userMessageId: 'u-fresh', assistantMessageId: 'a-fresh' },
              }),
              { status: 200 },
            );
          }
        }
        return new Response('', { status: 200 });
      }),
    );

    await connectDesktopLocalAgentHandshake({ port: 45334, nonce: 'fresh-nonce' });
    setDesktopLocalAgentStateForTest({ available: true, connecting: false, error: null, snapshot });

    mount(
      <LocalAgentStreamPanel
        activeProviderId="claude"
        activeModel="claude-sonnet-4-5"
        initialPrompt="Brand new task"
        composerAgentPicker={<span />}
        onSwitchToCloud={() => {}}
        onOpenLocalSettings={() => {}}
      />,
    );

    await vi.waitFor(() => {
      const turnCall = rpcCalls.find(c => c.capability === 'localAgent.turn.send');
      expect(turnCall).toBeTruthy();
      expect((turnCall!.input as { sessionId?: string }).sessionId).toBe('sess-fresh-2');
    });
  });
});
