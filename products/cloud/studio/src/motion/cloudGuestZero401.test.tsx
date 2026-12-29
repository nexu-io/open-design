// @vitest-environment happy-dom
import { act } from 'react';
import { buildCloudIntegrationInfo } from '../../../shared/integration';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { AgentTasksProvider, useOptionalAgentTasks } from '../super-agent/AgentTasksContext';
import {
  clearSuperAgentCache,
  fetchWorkspaceResources,
  getSuperAgentPreferences,
  listSuperAgentChats,
  prefetchSuperAgentWorkspace,
} from '../super-agent/superAgentClient';
import {
  dispatchCloudSignOutAccountChanged,
  setCachedCloudDisklessMode,
  setCloudAuthHint,
} from '../utils/cloudRuntime';
import {
  markHostedAccountSignedOut,
  resetAccountSummaryCacheForTest,
  syncHostedAccountAfterSignIn,
  useAccountSummary,
} from './AccountSettings';
import { useAssetBrowser } from './AssetBrowser';
import { invalidateAssetListCache, prefetchAssetList } from './assetClient';
import { flushBrowserDiagnostics, recordBrowserDiagnostic } from './diagnostics';
import { invalidateGatewayCache, loadGateway } from './gatewayClient';
import { MotionGoogleOneTap } from './googleOneTap';
import { clearPrivateSwrCache } from './swrCache';
import { useAgentRuntimes } from './useAgentRuntimes';
import { clearIntegrationInfoCache, prefetchIntegrationInfo, useIntegrationInfo } from './useIntegrationInfo';
import { useLocalAgents } from './useLocalAgents';
import { useWorkspace } from './useWorkspace';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function setCloudShellMeta(authState: 'guest' | 'session', oneTap: '0' | '1') {
  document.head.querySelectorAll('meta[name="openmotion-runtime"], meta[name="openmotion-auth"]').forEach(el => el.remove());
  const runtime = document.createElement('meta');
  runtime.name = 'openmotion-runtime';
  runtime.content = 'cloud-diskless';
  runtime.setAttribute('data-editor-open', '1');
  runtime.setAttribute('data-file-source', 'query');
  document.head.append(runtime);

  const auth = document.createElement('meta');
  auth.name = 'openmotion-auth';
  auth.content = authState;
  auth.setAttribute('data-one-tap', oneTap);
  document.head.append(auth);
}

async function flushUi(ms = 40) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

const publicIntegration = buildCloudIntegrationInfo({
  product: 'opengame', publicOrigin: 'https://game.example.test', version: '1.2.3', authMode: 'oidc', tools: [],
});

function GuestProbeHarness() {
  const { account } = useAccountSummary();
  const workspace = useWorkspace(async () => {});
  const tasks = useOptionalAgentTasks();
  const localAgents = useLocalAgents();
  const runtimes = useAgentRuntimes();
  const assets = useAssetBrowser({ kind: 'all', active: true });
  const integration = useIntegrationInfo();

  return (
    <div
      data-account-state={account?.state ?? 'none'}
      data-workspace-auth-required={String(workspace.authRequired)}
      data-project-count={String(workspace.projects.length)}
      data-task-count={String(tasks?.conversations.length ?? 0)}
      data-agent-count={String(localAgents.data?.agents.length ?? 0)}
      data-runtime-count={String(runtimes.data?.runtimes.length ?? 0)}
      data-assets-auth-required={String(assets.authRequired)}
      data-assets-count={String(assets.data?.assets.length ?? 0)}
      data-integration-loaded={String(Boolean(integration.info))}
    >
      <MotionGoogleOneTap
        account={account}
        accountError={false}
        hostChrome={false}
        bfBannerVisible={false}
        locale="en"
        refreshAccount={async () => undefined}
        onError={() => {}}
        navigateToPricing={() => {}}
      />
    </div>
  );
}

describe('Cloud guest zero-401 / zero-404 gating and sign-in transition', () => {
  let host: HTMLDivElement;
  let root: Root;
  const previousProduct = (window as { __OM_SOURCE_PRODUCT__?: unknown }).__OM_SOURCE_PRODUCT__;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearPrivateSwrCache();
    clearSuperAgentCache();
    clearIntegrationInfoCache();
    invalidateAssetListCache();
    invalidateGatewayCache();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    setCloudAuthHint(null);
    (window as { __OM_SOURCE_PRODUCT__?: unknown }).__OM_SOURCE_PRODUCT__ = 'opengame';
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.head.querySelectorAll('meta[name="openmotion-runtime"], meta[name="openmotion-auth"]').forEach(el => el.remove());
    if (previousProduct === undefined) {
      Reflect.deleteProperty(window, '__OM_SOURCE_PRODUCT__');
    } else {
      (window as { __OM_SOURCE_PRODUCT__?: unknown }).__OM_SOURCE_PRODUCT__ = previousProduct;
    }
    setCachedCloudDisklessMode(null);
    setCloudAuthHint(null);
    resetAccountSummaryCacheForTest();
    clearPrivateSwrCache();
    clearSuperAgentCache();
    clearIntegrationInfoCache();
    invalidateAssetListCache();
    invalidateGatewayCache();
    vi.unstubAllGlobals();
  });

  it('issues 0 auth-only 401 calls and 0 guest 404 calls on cloud guest landing, then loads full data after sign-in and stays quiet after logout', async () => {
    setCloudShellMeta('guest', '0');

    let signedIn = false;
    const requestedUrls: string[] = [];
    const statusByUrl: Array<{ url: string; status: number }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(url, location.origin).pathname;
      const fullPath = pathname + new URL(url, location.origin).search;
      requestedUrls.push(fullPath);

      const respond = (body: unknown, status = 200) => {
        statusByUrl.push({ url: fullPath, status });
        return new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      };

      if (pathname === '/motion-api/models/status') {
        return respond({ providers: [{ id: 'opendesign', available: true }], agents: [], routes: {}, capabilities: [] });
      }
      if (pathname === '/motion-api/models/catalog') {
        return respond({ provider: 'opendesign', mode: 'opendesign', defaults: {}, models: [] });
      }
      if (pathname === '/cloud-api/agent-runtimes') {
        return respond({
          deploymentMode: 'cloud',
          publicOrigin: 'https://game.example.test',
          localDirectAvailable: false,
          runtimes: [{ id: 'service:pilot', kind: 'remote-service', name: 'Cloud', status: 'online', agents: [], runnableAgentIds: ['pilot'] }],
          tokens: [],
          defaultRuntimeId: 'service:pilot',
        });
      }
      if (pathname === '/connect/integration') return respond(publicIntegration);
      if (pathname === '/auth/one-tap/challenge' || pathname === '/motion-api/capabilities') {
        return respond({ error: 'Not found' }, 404);
      }

      if (!signedIn) {
        return respond({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
      }

      if (pathname === '/motion-api/account/summary') {
        return respond({
          authenticated: true,
          authMode: 'oidc',
          user: { id: 'user-1', email: 'player@example.test', displayName: 'Player One' },
          activeWorkspace: { id: 'ws-1', slug: 'ws-1', name: 'Workspace', role: 'owner' },
          billing: { plan: 'plus', mediaEntitlement: 'included' },
        });
      }
      if (pathname === '/motion-api/projects') {
        return respond({ activeId: 'proj-1', projects: [{ id: 'proj-1', title: 'My Game' }], sessions: [] });
      }
      if (pathname === '/motion-api/project/status') {
        return respond({ projectId: 'proj-1', projectTitle: 'My Game', revision: 'r1', exportJob: null });
      }
      if (pathname === '/cloud-api/super-agent/chats') {
        return respond({ conversations: [{ id: 'chat-1', title: 'Build Game', state: 'idle', updatedAt: Date.now() }] });
      }
      if (pathname === '/cloud-api/super-agent/resources') {
        return respond({
          counts: { assets: 1, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 1, mediaProvidersAvailable: 1 },
          items: [],
          generatedAt: Date.now(),
        });
      }
      if (pathname === '/cloud-api/settings/agents') {
        return respond({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }], default: null });
      }
      if (pathname === '/motion-api/phase1/call' && init?.method?.toUpperCase() === 'POST') {
        return respond({ assets: [{ id: 'asset-1', name: 'Hero', modality: 'image', currentVersionId: 'v1', versions: [{ id: 'v1' }] }], total: 1, nextOffset: null });
      }
      if (pathname === '/motion-api/account/integration') {
        return respond({ transport: { type: 'streamable-http', url: 'https://opengame.example.test/mcp' }, product: 'opengame', version: '1.0.0', dataDirectory: '' });
      }
      if (pathname === '/motion-api/diagnostics/events') {
        return respond({ ok: true }, 202);
      }
      return respond({});
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AgentTasksProvider activeChatId={null}>
            <GuestProbeHarness />
          </AgentTasksProvider>
        </I18nProvider>,
      );
    });
    await flushUi(60);

    // Also exercise prefetches, diagnostics flush, direct super-agent reads, and cloud gateway warmup.
    prefetchSuperAgentWorkspace();
    prefetchAssetList({ modality: 'image', limit: 20 });
    prefetchIntegrationInfo();
    recordBrowserDiagnostic('activity_session', 'guest-visit');
    await flushBrowserDiagnostics();
    await listSuperAgentChats();
    await fetchWorkspaceResources({ limit: 48 });
    await getSuperAgentPreferences();
    await loadGateway();
    await flushUi(40);

    const probe = host.firstElementChild as HTMLElement;
    expect(probe.dataset.accountState).toBe('signed-out');
    expect(probe.dataset.workspaceAuthRequired).toBe('true');
    expect(probe.dataset.assetsAuthRequired).toBe('true');

    // Zero 401s and zero 404s on guest landing & warmups.
    expect(statusByUrl.filter(item => item.status === 401)).toEqual([]);
    expect(statusByUrl.filter(item => item.status === 404)).toEqual([]);
    expect(requestedUrls).not.toContain('/motion-api/account/summary');
    expect(requestedUrls).not.toContain('/motion-api/projects');
    expect(requestedUrls).not.toContain('/motion-api/project/status?view=summary');
    expect(requestedUrls).not.toContain('/cloud-api/super-agent/chats');
    expect(requestedUrls).not.toContain('/cloud-api/super-agent/resources?limit=48');
    expect(requestedUrls).not.toContain('/cloud-api/super-agent/preferences');
    expect(requestedUrls).toContain('/cloud-api/agent-runtimes');
    expect(probe.dataset.runtimeCount).toBe('1');
    expect(requestedUrls).not.toContain('/cloud-api/settings/agents');
    expect(requestedUrls).not.toContain('/motion-api/account/integration');
    expect(requestedUrls).not.toContain('/motion-api/integration');
    expect(requestedUrls).toContain('/connect/integration');
    expect(probe.dataset.integrationLoaded).toBe('true');
    expect(requestedUrls).not.toContain('/motion-api/diagnostics/events');
    expect(requestedUrls).not.toContain('/motion-api/phase1/call');
    expect(requestedUrls).not.toContain('/motion-api/models/capabilities');
    expect(requestedUrls).not.toContain('/motion-api/capabilities?action=catalog');
    expect(requestedUrls).not.toContain('/auth/one-tap/challenge');
    // Public cloud gateway catalog/status still loaded cleanly.
    expect(requestedUrls).toContain('/motion-api/models/status');
    expect(requestedUrls).toContain('/motion-api/models/catalog');

    // Transition to signed-in via popup OIDC helper + motion:account-changed -> full data loads immediately.
    signedIn = true;
    await act(async () => {
      const synced = await syncHostedAccountAfterSignIn();
      expect(synced?.state).toBe('signed-in');
      window.dispatchEvent(new Event('motion:account-changed'));
    });
    await flushUi(80);

    expect(probe.dataset.accountState).toBe('signed-in');
    expect(probe.dataset.workspaceAuthRequired).toBe('false');
    expect(probe.dataset.projectCount).toBe('1');
    expect(probe.dataset.taskCount).toBe('1');
    expect(probe.dataset.agentCount).toBe('1');
    expect(probe.dataset.runtimeCount).toBe('1');
    expect(probe.dataset.assetsAuthRequired).toBe('false');
    expect(probe.dataset.assetsCount).toBe('1');
    expect(requestedUrls).toContain('/motion-api/projects');
    expect(requestedUrls).toContain('/motion-api/project/status?view=summary');
    expect(requestedUrls).toContain('/cloud-api/super-agent/chats');
    expect(requestedUrls).toContain('/cloud-api/agent-runtimes');
    expect(requestedUrls).toContain('/cloud-api/settings/agents');
    expect(requestedUrls).toContain('/motion-api/phase1/call');

    // Sign out -> returns to guest state cleanly with zero 401 calls.
    signedIn = false;
    const callsBeforeLogout = statusByUrl.length;
    await act(async () => {
      markHostedAccountSignedOut();
      dispatchCloudSignOutAccountChanged();
    });
    await flushUi(60);

    expect(probe.dataset.accountState).toBe('signed-out');
    expect(probe.dataset.workspaceAuthRequired).toBe('true');
    expect(probe.dataset.projectCount).toBe('0');
    expect(probe.dataset.taskCount).toBe('0');
    expect(statusByUrl.slice(callsBeforeLogout).filter(item => item.status === 401)).toEqual([]);
  });

  it('recovers authenticated state when motion:account-changed fires directly from cloud guest mode', async () => {
    setCloudShellMeta('guest', '0');

    let signedIn = false;
    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(url, location.origin).pathname;
      requestedUrls.push(pathname);
      if (pathname === '/connect/integration') return Response.json(publicIntegration);
      if (pathname === '/cloud-api/agent-runtimes') return Response.json({ runtimes: [] });
      if (!signedIn) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      if (pathname === '/motion-api/account/summary') {
        return Response.json({
          authenticated: true,
          authMode: 'oidc',
          user: { id: 'user-2', email: 'direct@example.test', displayName: 'Direct User' },
          activeWorkspace: { id: 'ws-2', slug: 'ws-2', name: 'Workspace 2', role: 'owner' },
        });
      }
      if (pathname === '/motion-api/projects') {
        return Response.json({ activeId: 'proj-2', projects: [{ id: 'proj-2', title: 'Direct Game' }], sessions: [] });
      }
      if (pathname === '/motion-api/project/status') {
        return Response.json({ projectId: 'proj-2', projectTitle: 'Direct Game', revision: 'r1', exportJob: null });
      }
      if (pathname === '/cloud-api/super-agent/chats') return Response.json({ conversations: [] });
      if (pathname === '/cloud-api/agent-runtimes') return Response.json({ runtimes: [] });
      if (pathname === '/cloud-api/settings/agents') return Response.json({ agents: [] });
      if (pathname === '/motion-api/phase1/call') return Response.json({ assets: [], total: 0, nextOffset: null });
      return Response.json({});
    }));

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AgentTasksProvider activeChatId={null}>
            <GuestProbeHarness />
          </AgentTasksProvider>
        </I18nProvider>,
      );
    });
    await flushUi(50);
    expect([...new Set(requestedUrls)].sort()).toEqual(['/cloud-api/agent-runtimes', '/connect/integration']);

    signedIn = true;
    await act(async () => {
      window.dispatchEvent(new Event('motion:account-changed'));
    });
    await flushUi(80);

    const probe = host.firstElementChild as HTMLElement;
    expect(probe.dataset.accountState).toBe('signed-in');
    expect(probe.dataset.projectCount).toBe('1');
    expect(requestedUrls).toContain('/motion-api/account/summary');
    expect(requestedUrls).toContain('/motion-api/projects');
  });
});
