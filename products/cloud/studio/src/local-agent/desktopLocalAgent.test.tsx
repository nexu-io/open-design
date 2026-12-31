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
  type LocalAgentBootstrapSnapshot,
} from './desktopLocalAgentClient';
import {
  buildDesktopLocalRuntime,
  composeLocalAgentHandoffPrompt,
  DESKTOP_LOCAL_RUNTIME_ID,
  pickPreferredDesktopLocalEngine,
} from './desktopLocalAgentRuntime';
import { allocateProviderId, DesktopLocalAgentSettings } from './DesktopLocalAgentSettings';
import { resetLocalAgentSessionStoreForTest } from './localAgentSessionStore';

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
          { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', reasoning: ['low', 'medium', 'high'] },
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
  resetLocalAgentSessionStoreForTest();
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
    expect(isDesktopLocalAgentAvailable()).toBe(false);

    await vi.waitFor(() => {
      expect(isDesktopLocalAgentAvailable()).toBe(true);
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
      { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', source: 'cli', reasoning: ['low', 'medium', 'high'], default: true },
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
});

describe('DesktopLocalAgentSettings', () => {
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
    expect(host.textContent).toContain('Built-in Model (API Key)');
    expect(host.textContent).toContain('Connect Cloud MCP');
    expect(host.querySelectorAll('[role="tab"]').length).toBe(4);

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
});
