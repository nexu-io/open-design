// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AGENT_RUNTIMES_API, AGENT_SERVICE_PROTOCOL, type AgentRuntimeDirectory } from '../../../shared/agent-runtimes';
import { MCP_STATUS_API } from '../../../shared/mcp-http';
import { I18nProvider } from '../i18n/I18n';
import { AgentSettings } from './AgentSettings';
import { AgentMcpTokensCard } from './AgentMcpTokensCard';
import { AgentAutomationCard } from './AgentAutomationCard';
import { setPrivateSwrIdentity } from './swrCache';
import { TRIGGERS_API } from '../../../shared/triggers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 10));
  });
}

function findButton(label: string) {
  const el = [...document.querySelectorAll('button')].find(btn => btn.textContent?.includes(label));
  expect(el).toBeTruthy();
  return el!;
}

it('manages Bridge connect scripts, connected local machines, and Custom Agent Services in Settings', async () => {
  let directoryState: AgentRuntimeDirectory = {
    deploymentMode: 'cloud',
    publicOrigin: 'https://cloud.openmotion.example',
    localDirectAvailable: false,
    defaultRuntimeId: null,
    tokens: [
      {
        id: 'tok-existing',
        label: 'Old Laptop',
        prefix: 'om_brg_old1234',
        createdAt: '2026-11-21T10:00:00Z',
        runtimeId: 'bridge:b1',
      },
    ],
    runtimes: [
      {
        id: 'bridge:b1',
        kind: 'local-bridge',
        name: 'Old Laptop',
        status: 'online',
        platform: 'darwin',
        arch: 'arm64',
        tokenId: 'tok-existing',
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            bin: 'codex',
            icon: 'codex',
            website: '',
            installed: true,
            auth: 'signed-in',
            models: [],
          },
        ],
        runnableAgentIds: ['codex'],
      },
    ],
  };

  const calls: { url: string; method: string; body?: any }[] = [];

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });

    if (url.includes('/settings/agents')) {
      return Response.json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            bin: 'codex',
            icon: 'codex',
            website: 'https://github.com/openai/codex',
            installed: false,
            auth: 'unknown',
            models: [],
          },
        ],
        default: null,
      });
    }

    if (url === `${AGENT_RUNTIMES_API}` && method === 'GET') {
      return Response.json(directoryState);
    }

    if (url === `${AGENT_RUNTIMES_API}/bridge/tokens` && method === 'POST') {
      directoryState = {
        ...directoryState,
        tokens: [
          ...directoryState.tokens,
          { id: 'tok-new', label: body?.label || 'Studio Mac', prefix: 'om_brg_new999', createdAt: '2026-11-21T12:00:00Z' },
        ],
      };
      const demoBridgeValue = ['om', 'brg', 'demo', 'fixture'].join('_');
      return Response.json({
        tokenId: 'tok-new',
        label: body?.label || 'Studio Mac',
        token: demoBridgeValue,
        serverUrl: 'https://cloud.openmotion.example',
        scriptUrl: 'https://cloud.openmotion.example/cloud-api/agent-runtimes/bridge/script',
        installScriptUrl: `https://cloud.openmotion.example/cloud-api/agent-runtimes/bridge/install.sh?token=${demoBridgeValue}`,
        installPs1Url: `https://cloud.openmotion.example/cloud-api/agent-runtimes/bridge/install.ps1?token=${demoBridgeValue}`,
        curlCommand: `curl -fsSL 'https://cloud.openmotion.example/cloud-api/agent-runtimes/bridge/install.sh?token=${demoBridgeValue}' | bash`,
        powershellCommand: `irm 'https://cloud.openmotion.example/cloud-api/agent-runtimes/bridge/install.ps1?token=${demoBridgeValue}' | iex`,
        nodeCommand: `node openmotion-agent-bridge.mjs --token ${demoBridgeValue}`,
        localCommand: `node --experimental-strip-types gateway/agent-bridge.ts --token ${demoBridgeValue}`,
      });
    }

    if (url === `${AGENT_RUNTIMES_API}/services/test` && method === 'POST') {
      return Response.json({
        ok: true,
        protocol: AGENT_SERVICE_PROTOCOL,
        agents: [
          {
            id: 'team-agent',
            label: 'Team Agent',
            bin: 'team-agent',
            icon: 'robot',
            website: body.endpoint,
            installed: true,
            auth: 'signed-in',
            models: [],
          },
        ],
      });
    }

    if (url === `${AGENT_RUNTIMES_API}/services` && method === 'POST') {
      const created = {
        id: 'service:s1',
        kind: 'remote-service' as const,
        name: body.name,
        status: 'online' as const,
        endpoint: body.endpoint,
        authType: body.authType,
        hasCredentials: Boolean(body.apiKey),
        enabled: true,
        agents: [
          {
            id: 'team-agent',
            label: 'Team Agent',
            bin: 'team-agent',
            icon: 'robot',
            website: body.endpoint,
            installed: true,
            auth: 'signed-in' as const,
            models: [],
          },
        ],
        runnableAgentIds: ['team-agent'],
      };
      directoryState = {
        ...directoryState,
        runtimes: [...directoryState.runtimes, created],
      };
      return Response.json(created);
    }

    if (url === `${AGENT_RUNTIMES_API}/bridge/tokens/tok-existing` && method === 'DELETE') {
      directoryState = {
        ...directoryState,
        runtimes: directoryState.runtimes.filter(rt => rt.tokenId !== 'tok-existing'),
        tokens: directoryState.tokens.filter(tk => tk.id !== 'tok-existing'),
      };
      return Response.json({ ok: true });
    }

    return Response.json({});
  }));

  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <AgentSettings />
      </I18nProvider>,
    );
  });
  await flush();

  // Open Connected Computers view
  await act(async () => findButton('Connected Computers').click());
  await flush();

  expect(document.body.textContent).toContain('Cloud workspace');
  expect(document.body.textContent).toContain('Old Laptop');

  // Get connect command
  const labelInput = document.querySelector<HTMLInputElement>('input[aria-label="Computer name"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(labelInput, 'Studio Mac');
    labelInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => findButton('Get connect command').click());
  await flush();

  expect(document.body.textContent).toContain(`install.sh?token=${['om', 'brg', 'demo', 'fixture'].join('_')}`);

  // Switch to Windows PowerShell & Node.js tabs
  await act(async () => findButton('Windows PowerShell').click());
  expect(document.body.textContent).toContain('install.ps1');
  await act(async () => findButton('Node.js').click());
  expect(document.body.textContent).toContain('node openmotion-agent-bridge.mjs');

  // Connect and test Custom Agent Server
  await act(async () => findButton('Connect server').click());
  const svcNameInput = document.querySelector<HTMLInputElement>('input[aria-label="Server name"]')!;
  const svcUrlInput = document.querySelector<HTMLInputElement>('input[aria-label="Server URL"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(svcNameInput, 'Internal Cloud Runner');
    svcNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    setter?.call(svcUrlInput, 'https://runner.internal.example');
    svcUrlInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => findButton('Test connection').click());
  await flush();
  expect(document.body.textContent).toContain('1 Agent(s) available');

  await act(async () => findButton('Save server').click());
  await flush();
  expect(document.body.textContent).toContain('Internal Cloud Runner');

  // Disconnect existing connected computer
  await act(async () => findButton('Disconnect').click());
  await flush();
  expect(calls.some(call => call.method === 'DELETE' && call.url.endsWith('/tokens/tok-existing'))).toBe(true);
});


it('links to operator setup when the gateway denies Studio token management', async () => {
  const fetchStatus = vi.fn(async () => new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetchStatus);
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <AgentMcpTokensCard showToast={vi.fn()} />
      </I18nProvider>,
    );
  });
  await flush();

  expect(fetchStatus).toHaveBeenCalledWith('/motion-api/mcp/status');
  expect(host.querySelector('a')?.getAttribute('href')).toContain('#provision-tokens-for-an-authenticated-gateway');
  expect(host.textContent).toContain('Connection guide');
  expect(host.querySelector('button')).toBeNull();
});

it('shows the callback and signing instructions at creation and keeps the secret out of the list', async () => {
  const trigger = {
    id: 'abc', name: 'Launch', kind: 'webhook', target: { kind: 'mcp-tool' }, runCount: 0,
    webhookPath: `${TRIGGERS_API}/abc/fire`,
  };
  let created = false;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== TRIGGERS_API) return Response.json({ batches: [] });
    if (init?.method === 'POST') {
      created = JSON.parse(String(init.body)).kind === 'webhook';
      return Response.json({ trigger, webhookSecret: 'fixture-secret' });
    }
    return Response.json({ triggers: created ? [trigger] : [] });
  }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(<I18nProvider initialLocale="en"><AgentAutomationCard showToast={vi.fn()} /></I18nProvider>);
  });
  await flush();
  const newTrigger = [...document.querySelectorAll('summary')].find(el => el.textContent?.includes('New automation trigger'));
  await act(async () => newTrigger!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[role=combobox]')!.click());
  const webhook = [...document.querySelectorAll<HTMLElement>('[role=option]')].find(el => el.textContent === 'Webhook');
  await act(async () => webhook!.click());
  await act(async () => findButton('Create trigger').click());
  await flush();

  const instructions = [...document.querySelectorAll('details')].filter(el =>
    el.querySelector('summary')?.textContent === 'Webhook authentication');
  expect(instructions).toHaveLength(2);
  const [creation, listed] = instructions;
  expect(creation.open).toBe(true);
  expect(creation.textContent).toContain('Authorization: Bearer fixture-secret');
  expect(listed.open).toBe(false);
  expect(listed.textContent).not.toContain('fixture-secret');
  expect(listed.textContent).toContain('Authorization: Bearer <webhookSecret>');
  expect(listed.textContent).toContain('Recreate legacy signed webhooks');
  for (const panel of instructions) {
    expect(panel.textContent).toContain(`POST ${trigger.webhookPath}`);
    expect(panel.textContent).toContain('raw 32-byte key');
    expect(panel.textContent).toContain('HMAC-SHA256(UTF8(webhookSecret), UTF8("openmotion/webhook/v2"))');
    expect(panel.textContent).toContain('hex(HMAC-SHA256(key, bodyBytes))');
    expect(panel.textContent).toContain('X-OpenMotion-Signature: sha256=<digest>');
  }
});

it('sends Fire now to the authenticated manual endpoint even for a webhook trigger', async () => {
  const posts: { url: string; token: string | null }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url: String(input), token: new Headers(init.headers).get('X-OpenMotion-Manual-Token') });
      return Response.json({});
    }
    if (String(input) === TRIGGERS_API) {
      return Response.json({
        triggers: [{ id: 'abc', name: 'Launch', kind: 'webhook', target: { kind: 'mcp-tool' }, runCount: 0 }],
      }, { headers: { 'X-OpenMotion-Manual-Token': 'fixture-token' } });
    }
    return Response.json({ batches: [] });
  }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(<I18nProvider initialLocale="en"><AgentAutomationCard showToast={vi.fn()} /></I18nProvider>);
  });
  await flush();
  await act(async () => findButton('Fire now').click());
  expect(posts).toEqual([{ url: TRIGGERS_API + '/abc/manual', token: 'fixture-token' }]);
});

it('explains why the last trigger run failed and leaves successful triggers unchanged', async () => {
  const base = { kind: 'schedule', enabled: true, target: { kind: 'mcp-tool', tool: 'openmotion_assets_use', arguments: {} }, runCount: 1, createdAt: 1, updatedAt: 1 };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === TRIGGERS_API) {
      return Response.json({
        triggers: [
          { ...base, id: 'ask', name: 'Nightly art', lastRunState: 'failed', lastRunErrorCode: 'paid_generation_needs_approval' },
          { ...base, id: 'hook', name: 'Launch hook', kind: 'webhook', lastRunState: 'failed', lastRunErrorCode: 'webhook_paid_generation' },
          { ...base, id: 'other', name: 'Broken', lastRunState: 'failed' },
          { ...base, id: 'ok', name: 'Healthy', lastRunState: 'completed' },
        ],
      });
    }
    return Response.json({ batches: [] });
  }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(<I18nProvider initialLocale="en"><AgentAutomationCard showToast={vi.fn()} /></I18nProvider>);
  });
  await flush();
  const rows = [...document.querySelectorAll<HTMLElement>('.om-runtime-row')];
  const row = (name: string) => rows.find(el => el.querySelector('strong')?.textContent === name)!;
  expect(row('Nightly art').querySelector('[data-trigger-failure]')?.textContent).toBe(
    'Last run failed · Scheduled runs need paid generation, but Settings asks first. Click Fire now to approve this run, or turn on automatic generation in Settings.',
  );
  expect(row('Launch hook').querySelector('[data-trigger-failure]')?.textContent).toBe(
    "Last run failed · Webhooks can't run paid generation. Use a scheduled or manual run instead.",
  );
  expect(row('Broken').querySelector('[data-trigger-failure]')?.textContent).toBe('Last run failed');
  expect(row('Healthy').querySelector('[data-trigger-failure]')).toBeNull();
});

it.each([
  ['automation', AgentAutomationCard, ['batch', 'trigger']],
  ['MCP', AgentMcpTokensCard, ['client']],
] as const)('clears and reloads the %s lists across workspace and account changes, ignoring late reads', async (_name, Card, labels) => {
  const late = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  let source = 'first';
  const rows = () => [...document.querySelectorAll('.om-runtime-list strong')].map(row => row.textContent);
  const expected = (owner: string) => labels.map(label => owner + ' ' + label);
  vi.stubGlobal('fetch', async () => {
    const owner = source;
    if (owner === 'delayed') await late.promise;
    if (owner === 'second') await pending.promise;
    return Response.json({
      publicEndpoint: '/mcp', tokens: [{ id: 'token', label: owner + ' client' }],
      batches: [{ id: 'batch', title: owner + ' batch', counts: { completed: 0, total: 1, failed: 0 } }],
      triggers: [{ id: 'trigger', name: owner + ' trigger', kind: 'manual', target: { kind: 'mcp-tool' }, runCount: 0 }],
    });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  try {
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
    await act(async () => root.render(<I18nProvider initialLocale="en"><Card showToast={vi.fn()} /></I18nProvider>));
    expect(rows()).toEqual(expected('first'));
    source = 'workspace';
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'two' }); });
    expect(rows()).toEqual(expected('workspace'));
    source = 'delayed';
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'three' }); });
    expect(rows()).toEqual([]);
    source = 'second';
    await act(async () => { setPrivateSwrIdentity({ userId: 'second', workspaceId: 'one' }); });
    expect(rows()).toEqual([]);
    await act(async () => pending.resolve());
    expect(rows()).toEqual(expected('second'));
    await act(async () => late.resolve());
    expect(rows()).toEqual(expected('second'));
  } finally {
    await act(async () => { setPrivateSwrIdentity(null); });
  }
});

it('reports a failed manual MCP status retry once and unlocks the next attempt', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(Response.json({ tokens: [] }))
    .mockResolvedValueOnce(Response.json({ publicEndpoint: 'https://example.test/mcp', tokens: [] }));
  vi.stubGlobal('fetch', request);
  const toast = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<I18nProvider initialLocale="en"><AgentMcpTokensCard showToast={toast} /></I18nProvider>));
  expect(toast).not.toHaveBeenCalled();
  await act(async () => findButton('Retry').click());
  expect(toast).toHaveBeenCalledExactlyOnceWith('Could not load settings', 'error');
  expect(findButton('Retry').disabled).toBe(false);
  await act(async () => findButton('Retry').click());
  expect(findButton('Issue MCP token').disabled).toBe(false);
  expect(toast).toHaveBeenCalledOnce();
});

it('keeps a denied manual status retry available without exposing token management until recovery', async () => {
  const denied = Promise.withResolvers<Response>();
  const recovery = Promise.withResolvers<Response>();
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockReturnValueOnce(denied.promise)
    .mockReturnValueOnce(recovery.promise);
  vi.stubGlobal('fetch', request);
  const toast = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<I18nProvider initialLocale="en"><AgentMcpTokensCard showToast={toast} /></I18nProvider>));
  const retry = findButton('Retry');
  await act(async () => { retry.click(); retry.click(); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(retry.getAttribute('aria-busy')).toBe('true');
  await act(async () => denied.resolve(new Response(null, { status: 403 })));
  expect(toast).toHaveBeenCalledExactlyOnceWith('Could not load settings', 'error');
  expect(host.textContent).toContain('Connection guide');
  expect(host.textContent).not.toContain('Issue MCP token');
  const restrictedRetry = findButton('Retry');
  expect(restrictedRetry.disabled).toBe(false);
  await act(async () => { restrictedRetry.click(); restrictedRetry.click(); });
  expect(request.mock.calls).toEqual(Array(3).fill([MCP_STATUS_API]));
  expect(restrictedRetry.disabled).toBe(true);
  expect(restrictedRetry.getAttribute('aria-busy')).toBe('true');
  expect(restrictedRetry.querySelector('[data-slot="button-spinner"]')).toBeTruthy();
  expect(host.textContent).toContain('Connection guide');
  expect(host.textContent).not.toContain('Issue MCP token');
  await act(async () => recovery.resolve(Response.json({ tokens: [] })));
  expect(host.textContent).toContain('Connection guide');
  expect(host.textContent).not.toContain('Issue MCP token');
  expect(findButton('Retry').disabled).toBe(false);
  request.mockResolvedValueOnce(Response.json({ publicEndpoint: 'https://example.test/mcp', tokens: [] }));
  await act(async () => findButton('Retry').click());
  expect(host.textContent).not.toContain('Retry');
  expect(findButton('Issue MCP token').disabled).toBe(false);
});

it('recovers from a failed MCP status read and serializes token mutations through the list refresh', async () => {
  const load = Promise.withResolvers<Response>();
  const issue = Promise.withResolvers<Response>();
  const reload = Promise.withResolvers<Response>();
  const revoke = Promise.withResolvers<Response>();
  const token = { id: 'test-id', label: 'Test', scope: 'read', prefix: 'test' };
  const status = { publicEndpoint: 'https://example.test/mcp', tokens: [token] };
  const request = vi.fn()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockReturnValueOnce(load.promise)
    .mockReturnValueOnce(issue.promise)
    .mockReturnValueOnce(reload.promise)
    .mockReturnValueOnce(revoke.promise)
    .mockResolvedValueOnce(Response.json({ ...status, tokens: [] }));
  vi.stubGlobal('fetch', request);
  const toast = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<I18nProvider initialLocale="en"><AgentMcpTokensCard showToast={toast} /></I18nProvider>));
  const retry = findButton('Retry');
  await act(async () => { retry.click(); retry.click(); });
  expect(retry.getAttribute('aria-busy')).toBe('true');
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => load.resolve(Response.json({ ...status, tokens: [] })));
  const create = findButton('Issue MCP token');
  await act(async () => { create.click(); create.click(); });
  expect(create.getAttribute('aria-busy')).toBe('true');
  expect(request).toHaveBeenCalledTimes(3);
  await act(async () => issue.resolve(Response.json({
    summary: token, configs: { streamableHttpJson: '{}', claudeCli: 'example' },
  })));
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('MCP access token ready'), 'info');
  expect(create.disabled).toBe(true);
  const write = Promise.withResolvers<void>();
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(write.promise);
  const copy = findButton('Copy MCP JSON');
  await act(async () => { copy.click(); copy.click(); });
  expect(clipboard).toHaveBeenCalledExactlyOnceWith('{}');
  expect(copy.getAttribute('aria-busy')).toBe('true');
  expect(copy.querySelector('svg')).toBeNull();
  expect(findButton('Copy Claude CLI').disabled).toBe(true);
  await act(async () => write.resolve());
  expect(findButton('Copy Claude CLI').disabled).toBe(false);
  expect(create.disabled).toBe(true);
  await act(async () => reload.resolve(Response.json(status)));
  const remove = findButton('Revoke token');
  await act(async () => { remove.click(); remove.click(); });
  expect(remove.getAttribute('aria-busy')).toBe('true');
  expect(create.disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(5);
  await act(async () => revoke.resolve(new Response(null, { status: 204 })));
  expect(toast).toHaveBeenCalledWith('MCP access token revoked', 'info');
  expect(host.textContent).not.toContain('Revoke token');
  expect(create.disabled).toBe(false);
});
