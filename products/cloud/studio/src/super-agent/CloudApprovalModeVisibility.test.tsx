// @vitest-environment happy-dom
// Verifies that the composer Approval Mode shield trigger is hidden across both cloud/Pilot
// and local Agent runtimes (paid-media confirmation lives in Settings → General → Auto-generate
// multimodal assets), and that stale localStorage `on-request` never leaks into chat turns.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID, type AgentRuntimeDescriptor } from '../../../shared/agent-runtimes';
import { SUPER_AGENT_API, type SuperAgentChat } from '../../../shared/super-agent';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { writeStudioUiPreferences } from '../utils/studioUiPreferences';
import { ConversationStream } from './ConversationStream';
import { clearSuperAgentCache } from './superAgentClient';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockEventSource {
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

const PILOT_AGENT = {
  id: PILOT_AGENT_ID,
  label: 'Cloud',
  bin: PILOT_AGENT_ID,
  icon: 'cloud',
  installed: true,
  auth: 'signed-in' as const,
  models: [{ id: 'deepseek/deepseek-v4-flash', label: 'deepseek-v4-flash', default: true }],
};

const PILOT_RUNTIME: AgentRuntimeDescriptor = {
  id: PILOT_RUNTIME_ID,
  kind: 'remote-service',
  name: 'Cloud',
  status: 'online',
  agents: [PILOT_AGENT],
  runnableAgentIds: [PILOT_AGENT_ID],
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let originalFetch: typeof fetch;
let originalEventSource: typeof EventSource | undefined;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalEventSource = globalThis.EventSource;
  (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  writeStudioUiPreferences({ superAgentPermissionMode: 'auto' });
  clearSuperAgentCache();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  writeStudioUiPreferences({ superAgentPermissionMode: 'auto' });
  globalThis.fetch = originalFetch;
  (globalThis as { EventSource?: unknown }).EventSource = originalEventSource;
  setCachedCloudDisklessMode(null);
  clearSuperAgentCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderConversationStream(options: {
  runtimes?: AgentRuntimeDescriptor[];
  selection: { runtimeId?: string; engine: string; model: string; reasoning: string };
}) {
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <ConversationStream
          active
          chat={null}
          requestedMode="motion"
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={[]}
          agents={[{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }]}
          runtimes={options.runtimes}
          selection={options.selection}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={vi.fn(async () => true)}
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
}

it('hides the composer Approval Mode trigger in cloud mode and Pilot runtime', async () => {
  setCachedCloudDisklessMode(true);
  renderConversationStream({
    runtimes: [PILOT_RUNTIME],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'deepseek/deepseek-v4-flash', reasoning: 'default' },
  });
  await flush();

  expect(container!.querySelector('.om-sa-settings-trigger')).toBeNull();
  expect(container!.querySelector('button[aria-label="Agent settings"]')).toBeNull();
});

it('hides the composer Approval Mode trigger for local Agent runtimes too', async () => {
  setCachedCloudDisklessMode(false);
  renderConversationStream({
    selection: { engine: 'codex', model: 'gpt-5', reasoning: 'medium' },
  });
  await flush();

  expect(container!.querySelector('.om-sa-settings-trigger')).toBeNull();
  expect(container!.querySelector('button[aria-label="Agent settings"]')).toBeNull();
});

it('forces permissionMode auto on cloud turns even when localStorage has on-request saved', async () => {
  setCachedCloudDisklessMode(true);
  writeStudioUiPreferences({ superAgentPermissionMode: 'on-request' });

  const turns: Array<{ payload: Record<string, unknown>; headers: Headers }> = [];
  const chatId = '22222222-2222-4222-8222-222222222222';
  const existingChat: SuperAgentChat = {
    id: chatId,
    title: 'Logo animation',
    runtimeId: PILOT_RUNTIME_ID,
    engine: PILOT_AGENT_ID,
    model: 'deepseek/deepseek-v4-flash',
    threadId: 'pilot-session-1',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [
      { id: 'u1', role: 'user', text: 'Create a logo animation', createdAt: 1001, status: 'completed' },
      { id: 'a1', role: 'assistant', text: 'Ready.', createdAt: 1002, status: 'completed' },
    ],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.startsWith(apiUrl('account/summary'))) {
      return Response.json({ authenticated: true, user: { id: 'cloud-user' }, activeWorkspace: { id: 'cloud-workspace' } });
    }
    if (url.startsWith('/cloud-api/games')) return Response.json({ games: [], counts: {}, total: 0, nextOffset: null });
    if (url.startsWith('/cloud-api/settings/agents')) return Response.json({ agents: [PILOT_AGENT] });
    if (url.startsWith('/cloud-api/agent-runtimes')) {
      return Response.json({
        deploymentMode: 'cloud',
        publicOrigin: 'https://opengame.invalid',
        localDirectAvailable: false,
        defaultRuntimeId: PILOT_RUNTIME_ID,
        runtimes: [PILOT_RUNTIME],
        tokens: [],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return Response.json({ counts: {}, items: [], generatedAt: 1 });
    }
    if (url === `${SUPER_AGENT_API}/preferences`) {
      return Response.json({ preferences: { autoMultimodalGeneration: true, cloudModel: 'deepseek/deepseek-v4-flash' } });
    }
    if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && method === 'GET') {
      return Response.json({ conversation: existingChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}/turn` && method === 'POST') {
      turns.push({
        payload: JSON.parse(String(init?.body ?? '{}')),
        headers: new Headers(init?.headers),
      });
      return Response.json({ conversation: { ...existingChat, permissionMode: 'auto', state: 'running', updatedAt: 2010 } });
    }
    return Response.json({});
  }) as typeof fetch;

  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          requestedMode="motion"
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
    expect(container!.querySelector('.om-sa-composer [contenteditable="true"]')).toBeTruthy();
    expect(container!.textContent).toContain('Create a logo animation');
  }, { timeout: 5000 });

  expect(container!.querySelector('.om-sa-settings-trigger')).toBeNull();

  const editor = container!.querySelector<HTMLElement>('.om-sa-composer [contenteditable="true"]')!;
  await act(async () => {
    editor.focus();
    const doc = editor.ownerDocument;
    const p = editor.querySelector('p:last-of-type') ?? editor;
    const sel = doc.getSelection();
    if (sel) {
      const range = doc.createRange();
      range.setStart(p, p.childNodes.length);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      doc.dispatchEvent(new Event('selectionchange'));
    }
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'Make a golden logo sweep' }));
    await Promise.resolve();
  });
  await flush();

  const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');
  expect(sendBtn).toBeTruthy();
  await act(async () => {
    sendBtn!.click();
  });
  await vi.waitFor(() => {
    expect(turns).toHaveLength(1);
  }, { timeout: 5000 });

  expect(turns[0].payload.permissionMode).toBe('auto');
  expect(turns[0].headers.get('x-studio-draft-user-id')).toBe('cloud-user');
  expect(turns[0].headers.get('x-studio-draft-workspace-id')).toBe('cloud-workspace');
});

it('forces permissionMode auto on local Agent turns even when localStorage has on-request saved', async () => {
  setCachedCloudDisklessMode(false);
  writeStudioUiPreferences({ superAgentPermissionMode: 'on-request' });

  const turnPayloads: Array<Record<string, unknown>> = [];
  const chatId = '33333333-3333-4333-8333-333333333333';
  const existingChat: SuperAgentChat = {
    id: chatId,
    title: 'Local motion draft',
    engine: 'codex',
    model: 'gpt-5',
    threadId: 'local-session-1',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [
      { id: 'u1', role: 'user', text: 'Create a local draft', createdAt: 1001, status: 'completed' },
      { id: 'a1', role: 'assistant', text: 'Ready.', createdAt: 1002, status: 'completed' },
    ],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.includes('/settings/agents')) {
      return Response.json({
        agents: [{ id: 'codex', label: 'Codex', bin: 'codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }],
      });
    }
    if (url.endsWith('/agent-runtimes')) {
      return Response.json({
        deploymentMode: 'local',
        localDirectAvailable: true,
        runtimes: [],
        tokens: [],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return Response.json({ counts: {}, items: [], generatedAt: 1 });
    }
    if (url === `${SUPER_AGENT_API}/preferences`) {
      return Response.json({ preferences: { autoMultimodalGeneration: true } });
    }
    if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && method === 'GET') {
      return Response.json({ conversation: existingChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}/turn` && method === 'POST') {
      turnPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return Response.json({ conversation: { ...existingChat, permissionMode: 'auto', state: 'running', updatedAt: 2010 } });
    }
    return Response.json({});
  }) as typeof fetch;

  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          requestedMode="motion"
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
    expect(container!.querySelector('.om-sa-composer [contenteditable="true"]')).toBeTruthy();
    expect(container!.textContent).toContain('Create a local draft');
  }, { timeout: 5000 });

  expect(container!.querySelector('.om-sa-settings-trigger')).toBeNull();

  const editor = container!.querySelector<HTMLElement>('.om-sa-composer [contenteditable="true"]')!;
  await act(async () => {
    editor.focus();
    const doc = editor.ownerDocument;
    const p = editor.querySelector('p:last-of-type') ?? editor;
    const sel = doc.getSelection();
    if (sel) {
      const range = doc.createRange();
      range.setStart(p, p.childNodes.length);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      doc.dispatchEvent(new Event('selectionchange'));
    }
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'Polish transitions' }));
    await Promise.resolve();
  });
  await flush();

  const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');
  expect(sendBtn).toBeTruthy();
  await act(async () => {
    sendBtn!.click();
  });
  await vi.waitFor(() => {
    expect(turnPayloads.length).toBeGreaterThan(0);
  }, { timeout: 5000 });

  expect(turnPayloads[0].permissionMode).toBe('auto');
});
